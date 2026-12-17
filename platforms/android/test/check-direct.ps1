# Use a disposable HubLocal emulator with no direct app. Never use a release
# key. Optionally drive the English Android 16 prompts on this emulator.
param([Parameter(Mandatory)][string]$Emulator,[switch]$Exercise)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..\..").Path
$adb="$env:ANDROID_HOME\platform-tools\adb.exe"
$bin="$env:JAVA_HOME\bin"
$tools="$env:ANDROID_HOME\build-tools\36.0.0"
$platform="$env:ANDROID_HOME\platforms\android-36\android.jar"
if($PWD.Path -ne $root -or $Emulator -notmatch '^emulator-[0-9]+$' -or
   ((& $adb -s $Emulator emu avd name | Select-Object -First 1) -notmatch '^HubLocal')){
    throw 'Run from the Hub root with a disposable HubLocal emulator.'
}
if($Exercise -and ((& $adb -s $Emulator shell getprop ro.build.version.sdk) -ne '36' -or
    (& $adb -s $Emulator shell getprop ro.product.locale) -notmatch '^en')){
    throw 'Automated prompts require an English Android 16 test emulator.'
}
$packages=& $adb -s $Emulator shell pm list packages
if($LASTEXITCODE -or !$packages -or $packages -match '^package:(bot\.tugboat\.hub|org\.tugboathub\.directcheck)$'){
    throw 'Use a fresh emulator with neither the direct app nor this test installed.'
}
function Invoke-HubTestTool([string]$exe,[string[]]$parameters){
    & $exe @parameters
    if($LASTEXITCODE){throw "Test failed running $exe"}
}
$id=[Guid]::NewGuid().ToString('N')
$work=Join-Path $root "build\github\test-$id"
$keys=Join-Path ([IO.Path]::GetTempPath()) "HubFixture-$id"
$store=Join-Path $keys 'temporary.p12'
New-Item -ItemType Directory -Path $keys,"$work\assets","$work\classes","$work\dex" | Out-Null
$env:HUB_APK_PASSWORD=[Guid]::NewGuid().ToString('N')
try{
    Invoke-HubTestTool "$bin\keytool.exe" @('-genkeypair','-alias','hub','-keystore',$store,'-storetype','PKCS12','-storepass:env','HUB_APK_PASSWORD','-keyalg','RSA','-keysize','2048','-validity','7','-dname','CN=Hub Throwaway Test Only')
    Invoke-HubTestTool 'node.exe' @("$PSScriptRoot\direct.mjs",$keys,$work)
    $apk=& "$PSScriptRoot\..\build.ps1" -DirectChannel "$work\android.json" -DirectStore $store | Select-Object -Last 1
    $dir=Split-Path $apk -Parent
    Invoke-HubTestTool 'node.exe' @("$PSScriptRoot\direct.mjs",$keys,$work,$apk)
    $sign=@('sign','--ks',$store,'--ks-key-alias','hub','--ks-pass','env:HUB_APK_PASSWORD')
    $link=@('link','-I',$platform,'--min-sdk-version','26','--target-sdk-version','36')
    # Same app and key with a lower Android version code, not an old release.
    Push-Location $dir
    try{
        Invoke-HubTestTool "$tools\aapt2.exe" ($link+@('--manifest','AndroidManifest.xml','--version-code','1','--version-name','0.0.0-preview.1','--rename-manifest-package','bot.tugboat.hub','-o','stub.apk','res.zip'))
        Invoke-HubTestTool "$bin\jar.exe" @('uf','stub.apk','-C','dex','classes.dex','lib','assets')
        Invoke-HubTestTool "$tools\zipalign.exe" @('-P','16','4','stub.apk','stub-aligned.apk')
        Invoke-HubTestTool "$tools\apksigner.bat" ($sign+@('--out',"$work\earlier.apk",'stub-aligned.apk'))
    }finally{Pop-Location}
    Push-Location $work
    try{
        $xml='<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="org.tugboathub.directcheck"><application android:hasCode="true"/><instrumentation android:name="org.tugboathub.preview.ConfirmTest" android:targetPackage="bot.tugboat.hub"/></manifest>'
        [IO.File]::WriteAllText("$work\AndroidManifest.xml",$xml)
        Invoke-HubTestTool "$bin\javac.exe" @('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',"$tools\core-lambda-stubs.jar;$platform",'-cp',"$dir\app.jar",'-d','classes',"$PSScriptRoot\ConfirmTest.java")
        Invoke-HubTestTool "$bin\jar.exe" @('cf','test.jar','-C','classes','.')
        Invoke-HubTestTool "$tools\d8.bat" @('--min-api','26','--lib',$platform,'--classpath',"$dir\app.jar",'--output','dex','test.jar')
        Invoke-HubTestTool "$tools\aapt2.exe" ($link+@('--manifest','AndroidManifest.xml','-o','unsigned.apk'))
        Invoke-HubTestTool "$bin\jar.exe" @('uf0','unsigned.apk','-C','dex','classes.dex','assets')
        Invoke-HubTestTool "$tools\zipalign.exe" @('4','unsigned.apk','aligned.apk')
        Invoke-HubTestTool "$tools\apksigner.bat" ($sign+@('--out','confirm.apk','aligned.apk'))
        Invoke-HubTestTool $adb @('-s',$Emulator,'install','--no-incremental','earlier.apk')
        Invoke-HubTestTool $adb @('-s',$Emulator,'install','--no-incremental','confirm.apk')
        Invoke-HubTestTool $adb @('-s',$Emulator,'shell','am','instrument','org.tugboathub.directcheck/org.tugboathub.preview.ConfirmTest')
        if(!$Exercise){Write-Output "Choose Check now, Update, allow this source on the emulator, then Update, Download and Android's Update. Compare the installed APK to $apk"}
        Get-FileHash -LiteralPath $apk
    }finally{Pop-Location}
}finally{
    $env:HUB_APK_PASSWORD=$null
    foreach($file in @($store,"$keys\fixture.key")){
        if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file}
    }
    if(!(Get-ChildItem -LiteralPath $keys -Force)){Remove-Item -LiteralPath $keys}
}
if($Exercise){
    . "$PSScriptRoot\direct-ui.ps1"
    Test-HubDirectUpdate
}
