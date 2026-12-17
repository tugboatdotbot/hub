# Run after a normal preview build. This separate debug APK can read only
# the supplied synthetic clips. No microphone or network permission.
param([Parameter(Mandatory)][string]$PreviewBuild,[Parameter(Mandatory)][string]$SyntheticPcm)
$ErrorActionPreference='Stop'
$preview=(Resolve-Path -LiteralPath $PreviewBuild).Path
$inputDir=(Resolve-Path -LiteralPath $SyntheticPcm).Path
$code=Join-Path $PSScriptRoot '..\src'
$lab=Join-Path (Split-Path $preview) ('voice-check-'+[guid]::NewGuid().ToString('N').Substring(0,10))
$tools=Join-Path $env:ANDROID_HOME 'build-tools\36.0.0'
$platform=Join-Path $env:ANDROID_HOME 'platforms\android-36\android.jar'
$bin=Join-Path $env:JAVA_HOME 'bin'
function Invoke-LabTool([string]$tool,[string[]]$parameters){
  & $tool @parameters
  if($LASTEXITCODE){throw "Lab build failed at $tool"}
}
New-Item -ItemType Directory -Path $lab | Out-Null
Push-Location -LiteralPath $lab
try{
  New-Item -ItemType Directory -Path 'assets\clips','dex','classes' -Force | Out-Null
  $clips=Get-ChildItem -LiteralPath $inputDir -File | Where-Object {$_.Name -match '^v[12]-(0[1-9]|[12]\d|30)-(clean|noise)\.pcm$'}
  if($clips.Count -ne 120){throw 'Expected the shared set of 120 generated examples'}
  foreach($clip in $clips){
    if($clip.Length -gt 480000 -or $clip.Length%2){throw 'Invalid example'}
    Copy-Item -LiteralPath $clip.FullName -Destination 'assets\clips'
  }
  Copy-Item -LiteralPath "$preview\assets\wake.zip" -Destination 'assets'
  foreach($abi in 'arm64-v8a','x86_64'){
    New-Item -ItemType Directory -Path "lib\$abi" -Force | Out-Null
    Copy-Item -LiteralPath "$preview\lib\$abi\libvosk.so","$preview\lib\$abi\libjnidispatch.so" -Destination "lib\$abi"
  }
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.tugboathub.voicelab"><uses-sdk android:minSdkVersion="28" android:targetSdkVersion="36"/><application android:label="Hub voice test" android:extractNativeLibs="true" android:allowBackup="false" android:debuggable="true"><activity android:name="org.tugboathub.preview.VoiceLab" android:configChanges="orientation|screenSize" android:exported="true"/></application></manifest>' | Set-Content -LiteralPath 'AndroidManifest.xml' -Encoding ascii
  Invoke-LabTool "$tools\aapt2.exe" @('link','-I',$platform,'--manifest','AndroidManifest.xml','-o','unsigned.apk')
  Invoke-LabTool "$bin\javac.exe" @('-encoding','UTF-8','-source','17','-target','17','-classpath',"$platform;$preview\jna.jar;$preview\vosk.jar",'-d','classes',"$code\WakeDetector.java","$PSScriptRoot\VoiceLab.java")
  Invoke-LabTool "$bin\jar.exe" @('cf','app.jar','-C','classes','.')
  Invoke-LabTool "$tools\d8.bat" @('--release','--min-api','28','--lib',$platform,'--output','dex','app.jar',"$preview\jna.jar","$preview\vosk.jar")
  Invoke-LabTool "$bin\jar.exe" @('uf','unsigned.apk','-C','dex','classes.dex','lib','assets')
  Invoke-LabTool "$tools\zipalign.exe" @('-P','16','4','unsigned.apk','aligned.apk')
  $env:HUB_LAB_PASS=[Guid]::NewGuid().ToString('N')
  Invoke-LabTool "$bin\keytool.exe" @('-genkeypair','-alias','lab','-keystore','test.p12','-storepass:env','HUB_LAB_PASS','-keyalg','RSA','-keysize','2048','-validity','30','-dname','CN=Offline Hub Voice Test')
  Invoke-LabTool "$tools\apksigner.bat" @('sign','--ks','test.p12','--ks-pass','env:HUB_LAB_PASS','--out','VoiceLab.apk','aligned.apk')
  Invoke-LabTool "$tools\apksigner.bat" @('verify','VoiceLab.apk')
  $data=& "$tools\aapt2.exe" dump badging 'VoiceLab.apk'
  if($LASTEXITCODE -or !($data -match "package: name='org.tugboathub.voicelab'") -or ($data -match '^uses-permission')){throw 'Unexpected identity or permissions'}
  Write-Output "$lab\VoiceLab.apk"
}finally{$env:HUB_LAB_PASS=$null;Pop-Location}
