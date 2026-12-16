# Requires JDK 21, Android SDK platform 36 and build tools 36.0.0.
# The local preview key must stay outside version control.
param([string]$Sdk=$env:ANDROID_HOME,[string]$Jdk=$env:JAVA_HOME,[string]$SigningDirectory,
      [string]$BundleTool,[string]$ApplicationId='org.tugboathub.preview',
      [string]$UploadStore,[string]$UploadAlias,
      [string]$DirectChannel,[string]$DirectStore,[string]$DirectAlias='hub')
$ErrorActionPreference="Stop"
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$version=(Get-Content -LiteralPath (Join-Path $root 'src\version.json') -Raw | ConvertFrom-Json).version
if($version -notmatch '^(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$'){throw 'Unexpected version'}
$code=[int]$Matches[1]*10000000+[int]$Matches[2]*10000+[int]$Matches[3]*100
if($Matches[4]){$code+=[int]$Matches[4]}else{$code+=99}
if([int]$Matches[2] -gt 999 -or [int]$Matches[3] -gt 99 -or [int]$Matches[4] -gt 98 -or $code -lt 1 -or $code -gt 2100000000){throw 'Choose a unique Android version code.'}
if($ApplicationId -cnotmatch '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'){throw 'Check the Android application ID.'}
if($DirectChannel -or $DirectStore){
  if(!$DirectChannel -or !$DirectStore -or !$env:HUB_APK_PASSWORD -or !$DirectAlias -or
     $SigningDirectory -or $UploadStore -or $UploadAlias -or $BundleTool -or $ApplicationId -cne 'org.tugboathub.preview'){
    throw 'Supply the direct channel, separate signing keystore and HUB_APK_PASSWORD. Do not mix app distribution methods.'
  }
  $ApplicationId='bot.tugboat.hub'
  $DirectChannel=(Resolve-Path -LiteralPath $DirectChannel).Path
  $DirectStore=(Resolve-Path -LiteralPath $DirectStore).Path
  if($DirectStore.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Keep direct signing keys outside the checkout.'}
}elseif($UploadStore -or $UploadAlias -or $ApplicationId -cne 'org.tugboathub.preview'){
  if(!$UploadStore -or !$UploadAlias -or !$env:HUB_UPLOAD_PASSWORD -or !$BundleTool -or $SigningDirectory -or $ApplicationId -ceq 'org.tugboathub.preview'){
    throw 'For a distribution bundle use a separate application ID, bundletool, upload keystore, alias and HUB_UPLOAD_PASSWORD.'
  }
  $UploadStore=(Resolve-Path -LiteralPath $UploadStore).Path
  if($UploadStore.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Keep upload keys outside the checkout.'}
}
if($BundleTool){
  $BundleTool=(Resolve-Path -LiteralPath $BundleTool).Path
  if((Get-FileHash -LiteralPath $BundleTool).Hash -ne 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29'){throw 'Use the official bundletool-all-1.18.3.jar.'}
}
$base=Join-Path $root 'build\android'
$work=Join-Path $base ([Guid]::NewGuid().ToString('N').Substring(0,10))
$tools=Join-Path $Sdk 'build-tools\36.0.0'
$platform=Join-Path $Sdk 'platforms\android-36\android.jar'
$env:JAVA_HOME=$Jdk
$bin=Join-Path $Jdk 'bin'
$apk=Join-Path $work "Tugboat-Hub-$version-Android.apk"
$sign=if($SigningDirectory){(Resolve-Path -LiteralPath $SigningDirectory).Path}else{$base}
$store=Join-Path $sign 'local-preview.p12'
$key=Join-Path $sign 'local-preview.secret'
if($SigningDirectory -and (!(Test-Path $store) -or !(Test-Path $key))){throw 'Existing preview key required.'}
$d=Join-Path $root 'build\wake'
New-Item -ItemType Directory -Path $d -Force|Out-Null
$runtime=Join-Path $root 'build\android-node'
New-Item -ItemType Directory -Path $runtime -Force|Out-Null
$items=[ordered]@{
 'vosk.aar'='https://repo.maven.apache.org/maven2/com/alphacephei/vosk-android/0.3.75/vosk-android-0.3.75.aar'
 'jna.aar'='https://repo.maven.apache.org/maven2/net/java/dev/jna/jna/5.18.1/jna-5.18.1.aar'
 'zxing.jar'='https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.4/core-3.5.4.jar'
 'model.zip'='https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip'
}
$sha=@{
 'vosk.aar'='AB2F8B91AC8051561AA325546B35FED9A68B36B8121BAC5C6FB927525C4ADFAD'
 'jna.aar'='7F053E3EC99E14DD71259C82C1C8A02738D64A13C31226B2ACC170F3060951E0'
 'zxing.jar'='71DE5D89341B5FCF5DD89DA7F44E84D825D0E084CDF3EC77C9ABE26B0F0CEB13'
 'model.zip'='30F26242C4EB449F948E42CB302DD7A686CB29A3423A8367F99FF41780942498'
}
foreach($i in $items.GetEnumerator()){
  $path=Join-Path $d $i.Key
  if(!(Test-Path -LiteralPath $path)){Invoke-WebRequest $i.Value -OutFile $path -UseBasicParsing}
  if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $sha[$i.Key]){throw "Check $path"}
}
foreach($dir in @('lib','assets','classes','tests','dex','res\drawable-nodpi')){New-Item -ItemType Directory -Path (Join-Path $work $dir) | Out-Null}
Copy-Item -LiteralPath (Join-Path $root 'src\shell\icons\icon-192.png') -Destination "$work\res\drawable-nodpi\hub.png"
function Invoke-AndroidBuildTool([string]$tool,[string[]]$parameters){
  & $tool @parameters
  if($LASTEXITCODE -ne 0){throw "Failed to run $tool"}
}
Push-Location $work
try{
  $manifest="$PSScriptRoot\AndroidManifest.xml"
  if($DirectChannel){
    Invoke-AndroidBuildTool 'node.exe' @("$root\platforms\github\channel.mjs",'android',$DirectChannel,$version,"$work\assets\channel.json")
    # Only the GitHub APK may offer the system package installer. Neither
    # Play nor local preview builds include this permission or provider.
    $xml=[IO.File]::ReadAllText($manifest)
    $xml=$xml.Replace('<uses-permission android:name="android.permission.INTERNET"/>','<uses-permission android:name="android.permission.INTERNET"/><uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>')
    $xml=$xml.Replace('</application>','<provider android:name="org.tugboathub.preview.UpdateFile" android:authorities="bot.tugboat.hub.updates" android:exported="false" android:grantUriPermissions="true"/></application>')
    $manifest="$work\AndroidManifest.xml"
    [IO.File]::WriteAllText($manifest,$xml)
  }
  Copy-Item -LiteralPath "$PSScriptRoot\NOTICE.txt","$PSScriptRoot\Apache-2.0.txt" -Destination 'assets'
  Copy-Item -LiteralPath "$d\model.zip" -Destination "assets\wake.zip"
  Copy-Item -LiteralPath "$d\zxing.jar"
  foreach($name in @("jna","vosk")){
    Invoke-AndroidBuildTool 'tar.exe' @('-xf',"$d\$name.aar",'classes.jar','jni/arm64-v8a','jni/x86_64')
    Move-Item -LiteralPath 'classes.jar' -Destination "$name.jar"
    Copy-Item -Path 'jni\*' -Destination 'lib' -Recurse -Force
  }
  # Android executes only the native binary selected and extracted at APK
  # install. No runtime downloader, shell, Termux or writable executable.
  $hashes=@{
    arm64='5129db8ae61ed9f0749d4a55fdf49a318d502c4b6adde88e0b4c8a8a7324f95e'
    x64='0afbfac9fe16580a12ee0ac6627ca5b80efe12f00dbb525d37615f04322414f9'
  }
  foreach($arch in @('arm64','x64')){
    $abi=if($arch -eq 'arm64'){'arm64-v8a'}else{'x86_64'}
    $name="node-v24.24.0-android-$arch"
    $path=Join-Path $runtime "$name.tar.xz"
    if(!(Test-Path -LiteralPath $path)){
      Invoke-WebRequest "https://github.com/sigmaSd/node-android/releases/download/v24.24.0/$name.tar.xz" -OutFile $path -UseBasicParsing
    }
    if((Get-FileHash -LiteralPath $path).Hash -ne $hashes[$arch]){throw "Unexpected Android runtime for $arch"}
    Invoke-AndroidBuildTool 'tar.exe' @('-xf',$path,"$name/node","$name/LICENSE","$name/BUILD-INFO")
    Copy-Item -LiteralPath "$name\node" -Destination "lib\$abi\libnode.so"
    Copy-Item -LiteralPath "$name\LICENSE" -Destination "assets\node-$arch-LICENSE.txt"
    Copy-Item -LiteralPath "$name\BUILD-INFO" -Destination "assets\node-$arch-BUILD-INFO.txt"
  }
  $pack=@("$root\tools\pack-trial.mjs","$work\home","--standalone")
  if(Test-Path -LiteralPath "$root\build\meadow\tablet\meadow2.html"){$pack+='--tablet'}
  Invoke-AndroidBuildTool 'node.exe' $pack
  Copy-Item -LiteralPath "$root\tools\tablet-engine.mjs" -Destination 'home\tools'
  # The app's offline sample uses a bundled forecast, with no network access.
  New-Item -ItemType Directory -Path 'home\tests\fixtures' -Force | Out-Null
  Copy-Item -LiteralPath "$root\tests\fixtures\nws-points.json","$root\tests\fixtures\nws-hourly.json" -Destination 'home\tests\fixtures'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory("$work\home","$work\assets\home.zip")
  Invoke-AndroidBuildTool "$bin\javac.exe" @('-encoding','UTF-8','-d','tests',"$PSScriptRoot\src\HomeAddress.java","$PSScriptRoot\test\AddressCheck.java","$PSScriptRoot\src\Utterance.java","$PSScriptRoot\test\UtteranceCheck.java")
  Invoke-AndroidBuildTool "$bin\javac.exe" @('-encoding','UTF-8','-d','tests',"$PSScriptRoot\src\ReleaseCheck.java","$PSScriptRoot\test\ReleaseCheckTest.java")
  Invoke-AndroidBuildTool "node.exe" @("$PSScriptRoot\test\release.mjs")
  Invoke-AndroidBuildTool "node.exe" @("$PSScriptRoot\test\invitation.mjs")
  Invoke-AndroidBuildTool "$bin\javac.exe" @('-encoding','UTF-8','-cp','zxing.jar','-d','tests',"$PSScriptRoot\test\InvitationCheck.java")
  Invoke-AndroidBuildTool "$bin\java.exe" @('-cp','tests;zxing.jar','InvitationCheck')
  Invoke-AndroidBuildTool "$bin\java.exe" @('-cp','tests','AddressCheck')
  Invoke-AndroidBuildTool "$bin\java.exe" @('-cp','tests','UtteranceCheck')
  Invoke-AndroidBuildTool "$tools\aapt2.exe" @('compile','--dir','res','-o','res.zip')
  $link=@('link','-I',$platform,'--manifest',$manifest,'--min-sdk-version','26','--target-sdk-version','36','--version-code',"$code",'--version-name',$version)
  if($UploadStore -or $DirectChannel){$link+=@('--rename-manifest-package',$ApplicationId)}
  if(!$UploadStore){Invoke-AndroidBuildTool "$tools\aapt2.exe" ($link+@('-o','unsigned.apk','res.zip'))}
  $sources=@(Get-ChildItem -LiteralPath "$PSScriptRoot\src" -Filter '*.java' | ForEach-Object {$_.FullName})
  Invoke-AndroidBuildTool "$bin\javac.exe" (@('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',"$tools\core-lambda-stubs.jar;$platform",'-cp','jna.jar;vosk.jar;zxing.jar','-d','classes')+$sources)
  Invoke-AndroidBuildTool "$bin\jar.exe" @('cf','app.jar','-C','classes','.')
  Invoke-AndroidBuildTool "$tools\d8.bat" @('--release','--min-api','26','--lib',$platform,'--output','dex','app.jar','jna.jar','vosk.jar','zxing.jar')
  if($BundleTool){
    # Preserve install-time extraction. TabletHome executes the packaged
    # runtime from nativeLibraryDir, never from writable application data.
    Invoke-AndroidBuildTool "$tools\aapt2.exe" ($link+@('--proto-format','-o','resources.zip','res.zip'))
    Expand-Archive -LiteralPath 'resources.zip' -DestinationPath 'module'
    New-Item -ItemType Directory -Path 'module\manifest' | Out-Null
    Move-Item -LiteralPath 'module\AndroidManifest.xml' -Destination 'module\manifest\AndroidManifest.xml'
    Invoke-AndroidBuildTool "$bin\jar.exe" @('cMf','base.zip','-C','module','.','dex','lib','assets')
    [IO.File]::WriteAllText("$work\BundleConfig.json",'{"optimizations":{"uncompressNativeLibraries":{"enabled":false}}}')
    $aab=Join-Path $work "Tugboat-Hub-$version-Android.aab"
    Invoke-AndroidBuildTool "$bin\java.exe" @('-jar',$BundleTool,'build-bundle','--modules=base.zip','--config=BundleConfig.json',"--output=$aab")
    Invoke-AndroidBuildTool "$bin\java.exe" @('-jar',$BundleTool,'validate',"--bundle=$aab")
    if($UploadStore){
      Invoke-AndroidBuildTool "$bin\jarsigner.exe" @('-keystore',$UploadStore,'-storepass:env','HUB_UPLOAD_PASSWORD',$aab,$UploadAlias)
      Invoke-AndroidBuildTool "$bin\jarsigner.exe" @('-verify',$aab)
      Write-Output $aab
      return
    }
  }
  Invoke-AndroidBuildTool "$bin\jar.exe" @('uf','unsigned.apk','-C','dex','classes.dex','lib','assets')
  Invoke-AndroidBuildTool "$tools\zipalign.exe" @('-P','16','4','unsigned.apk','aligned.apk')
  if($DirectChannel){
    Invoke-AndroidBuildTool "$tools\apksigner.bat" @('sign','--ks',$DirectStore,'--ks-key-alias',$DirectAlias,'--ks-pass','env:HUB_APK_PASSWORD','--out',$apk,'aligned.apk')
    Invoke-AndroidBuildTool "$tools\apksigner.bat" @('verify','--verbose','--print-certs',$apk)
    $badging=& "$tools\aapt2.exe" dump badging $apk
    if($LASTEXITCODE -or !$badging[0].StartsWith("package: name='$ApplicationId' versionCode='$code' versionName='$version'") -or
       !($badging -match "launchable-activity: name='org.tugboathub.preview.HubActivity'") -or !($badging -match 'android.permission.REQUEST_INSTALL_PACKAGES')){
      throw 'Unexpected identity, launcher or installer permission.'
    }
    Write-Output $apk
    return
  }
  if(!(Test-Path -LiteralPath $store)){
    if(Test-Path -LiteralPath $key){throw 'Check the existing preview key before continuing.'}
    $env:HUB_BUILD_PASS=[Guid]::NewGuid().ToString('N')
    Invoke-AndroidBuildTool "$bin\keytool.exe" @('-genkeypair','-alias','preview','-keystore',$store,'-storetype','PKCS12','-storepass:env','HUB_BUILD_PASS','-keyalg','RSA','-keysize','2048','-validity','3650','-dname','CN=Tugboat Hub Local Preview')
    [IO.File]::WriteAllText($key,$env:HUB_BUILD_PASS)
  }
  $env:HUB_BUILD_PASS=[IO.File]::ReadAllText($key)
  Invoke-AndroidBuildTool "$tools\apksigner.bat" @('sign','--ks',$store,'--ks-pass','env:HUB_BUILD_PASS','--out',$apk,'aligned.apk')
  Invoke-AndroidBuildTool "$tools\apksigner.bat" @('verify','--verbose',$apk)
  if($BundleTool){
    Invoke-AndroidBuildTool "$bin\jarsigner.exe" @('-keystore',$store,'-storepass:env','HUB_BUILD_PASS',$aab,'preview')
    Invoke-AndroidBuildTool "$bin\jarsigner.exe" @('-verify',$aab)
    Write-Output $aab
  }
  Write-Output $apk
}finally{
  $env:HUB_BUILD_PASS=$null
  Pop-Location
}
