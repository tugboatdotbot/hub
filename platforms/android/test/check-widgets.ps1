# Use a disposable emulator named HubLocal* with a fresh tablet home.
# Use the same development key directory as build.ps1, never a release key.
param([Parameter(Mandatory)][string]$Emulator,[Parameter(Mandatory)][string]$AppBuild,
      [ValidateSet("decode","check","reopen","seed","restore","prepare","resume","back","feedback","quiet","painting","painting-reopen")][string]$Step='check',[string]$Voice='heart',[string]$Samples,
      [string]$SigningDirectory="$PSScriptRoot\..\..\..\build\android")
$ErrorActionPreference='Stop'
$adb="$env:ANDROID_HOME\platform-tools\adb.exe"
if($Emulator -notmatch '^emulator-[0-9]+$' -or
   ((& $adb -s $Emulator emu avd name | Select-Object -First 1) -notmatch '^HubLocal')){
  throw 'Use a disposable HubLocal emulator only.'
}
if($Step -eq 'quiet'){
  $port=$Emulator.Substring('emulator-'.Length)
  $muted=Get-CimInstance Win32_Process -Filter "Name LIKE 'qemu-system%'" | Where-Object {
    $_.CommandLine -match "\b$port\b" -and $_.CommandLine -match '\bHubLocal' -and $_.CommandLine -match ' -no-audio\b'
  }
  if(!$muted -or (& $adb -s $Emulator shell settings get global airplane_mode_on) -ne '1'){
    throw 'Use an offline HubLocal emulator started with -no-audio and an explicit port.'
  }
}
$dir=(Resolve-Path -LiteralPath $AppBuild).Path
if($Samples){$Samples=(Resolve-Path -LiteralPath $Samples).Path}
$bin="$env:JAVA_HOME\bin"
$tools="$env:ANDROID_HOME\build-tools\36.0.0"
$platform="$env:ANDROID_HOME\platforms\android-36\android.jar"
$work=Join-Path $dir ('widget-test-'+[Guid]::NewGuid().ToString('N').Substring(0,6))
$key=(Resolve-Path -LiteralPath $SigningDirectory).Path
function Invoke-WidgetTool([string]$exe,[string[]]$parameters){
  & $exe @parameters
  if($LASTEXITCODE){throw "Tool failed $exe"}
}
New-Item -ItemType Directory -Path "$work\classes","$work\dex" |Out-Null
Push-Location $work
try{
  $xml='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.tugboathub.widgetcheck"><application android:hasCode="true"/><instrumentation android:name="org.tugboathub.preview.WidgetCheck" android:targetPackage="org.tugboathub.preview"/></manifest>'
  [IO.File]::WriteAllText("$work\AndroidManifest.xml",$xml)
  if($Step -in 'seed','restore','reopen','resume','back','quiet','painting','painting-reopen'){
    New-Item -ItemType Directory -Path "$work\assets" | Out-Null
  }elseif($Samples){
    # Reuse only the named synthetic clips from widget-audio.mjs.
    New-Item -ItemType Directory -Path "$work\assets" | Out-Null
    foreach($clip in 'packing','beach','create','name','add','negative','install','garden','count'){
      $file=Get-Item -LiteralPath (Join-Path $Samples "$clip.pcm")
      if($file.Length -lt 16000 -or $file.Length -gt 480000 -or $file.Length%2){throw "Check synthetic clip $clip"}
      Copy-Item -LiteralPath $file.FullName -Destination "$work\assets\$clip.pcm"
    }
  }else{Invoke-WidgetTool 'node.exe' @("$PSScriptRoot\widget-audio.mjs","$work\assets",$Voice)}
  Invoke-WidgetTool "$bin\javac.exe" @('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',"$tools\core-lambda-stubs.jar;$platform",'-cp',"$dir\app.jar;$dir\vosk.jar;$dir\jna.jar",'-d','classes',"$PSScriptRoot\WidgetCheck.java")
  Invoke-WidgetTool "$bin\jar.exe" @('cf','test.jar','-C','classes','.')
  Invoke-WidgetTool "$tools\d8.bat" @('--min-api','26','--lib',$platform,'--classpath',"$dir\app.jar",'--output','dex','test.jar')
  Invoke-WidgetTool "$tools\aapt2.exe" @('link','-I',$platform,'--manifest','AndroidManifest.xml','--min-sdk-version','26','--target-sdk-version','36','-o','unsigned.apk')
  Invoke-WidgetTool "$bin\jar.exe" @('uf','unsigned.apk','-C','dex','classes.dex','assets')
  Invoke-WidgetTool "$tools\zipalign.exe" @('4','unsigned.apk','aligned.apk')
  $env:HUB_BUILD_PASS=[IO.File]::ReadAllText("$key\local-preview.secret")
  Invoke-WidgetTool "$tools\apksigner.bat" @('sign','--ks',"$key\local-preview.p12",'--ks-pass','env:HUB_BUILD_PASS','--out','test.apk','aligned.apk')
  Invoke-WidgetTool $adb @('-s',$Emulator,'install','-r','test.apk')
  $out=Invoke-WidgetTool $adb @('-s',$Emulator,'shell','am','instrument','-w','-e','step',$Step,'org.tugboathub.widgetcheck/org.tugboathub.preview.WidgetCheck')
  $out
  if(($out|Out-String) -notmatch "PASS offline $Step"){throw "Android widget test failed"}
}finally{
  $env:HUB_BUILD_PASS=$null
  Pop-Location
}
