# Invoked after check-direct creates the disposable app and instrumentation.
# Exercise the real English Android 16 settings and package installer.
# A separate test feed supplies exactly one local APK, without publisher keys.
function Test-HubDirectUpdate {
    if($Emulator -notmatch '^emulator-\d+$' -or
       ((& $adb -s $Emulator emu avd name | Select-Object -First 1) -notmatch '^HubLocal') -or
       (& $adb -s $Emulator shell getprop ro.build.version.sdk) -ne '36'){
        throw 'Use a disposable HubLocal Android 16 emulator.'
    }
    function Invoke-HubEmulator {
        & $adb -s $Emulator @args
        if($LASTEXITCODE){throw 'Lost the test emulator.'}
    }
    function Find-HubControl([string]$label,[string]$package){
        $until=[DateTime]::UtcNow.AddSeconds(50)
        do{
            $raw=Invoke-HubEmulator exec-out uiautomator dump /dev/tty | Out-String
            if($raw -match '(?s)(<hierarchy.*</hierarchy>)'){
                $nodes=([xml]$Matches[1]).SelectNodes('//node')
                $item=@($nodes|Where-Object {($_.text -eq $label -or $_.'content-desc' -eq $label) -and
                    $_.enabled -eq 'true' -and $_.package -match $package})
                if($item.Count -eq 1){return $item[0]}
            }
            Start-Sleep -Milliseconds 400
        }while([DateTime]::UtcNow -lt $until)
        throw "Expected a unique $label on the test emulator."
    }
    function Press-HubControl([string]$label,[string]$package='^bot\.tugboat\.hub$'){
        $control=Find-HubControl $label $package
        if($control.bounds -notmatch '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$'){throw "No bounds for $label"}
        $x=[int](([int]$Matches[1]+[int]$Matches[3])/2)
        $y=[int](([int]$Matches[2]+[int]$Matches[4])/2)
        Invoke-HubEmulator shell input tap $x $y
        Start-Sleep -Milliseconds 600
    }
    function Assert-HubInstalled([string]$file){
        $paths=@(Invoke-HubEmulator shell pm path bot.tugboat.hub)
        if($paths.Count -ne 1 -or $paths[0] -notmatch '^package:(/data/app/[^ ]+/base\.apk)$'){throw 'Missing test app.'}
        $installed=Join-Path $work 'installed.apk'
        Invoke-HubEmulator pull $Matches[1] $installed | Out-Null
        if((Get-FileHash -LiteralPath $installed).Hash -ne (Get-FileHash -LiteralPath $file).Hash){
            throw 'Android installed different bytes than expected.'
        }
    }
    $installer='^com\.(android|google\.android)\.packageinstaller$'
    $settings='^com\.android\.settings$'
    $daily='Check GitHub daily while Hub is open'
    Press-HubControl $daily
    Press-HubControl 'Update'
    Press-HubControl 'Settings'
    $null=Find-HubControl 'Tugboat Hub' $settings
    $null=Find-HubControl '0.0.0-preview.1' $settings
    Press-HubControl 'Allow from this source' $settings
    Invoke-HubEmulator shell input keyevent BACK
    foreach($choice in 'Cancel','Update'){
        Press-HubControl 'Update'
        Press-HubControl 'Download'
        $null=Find-HubControl 'Do you want to update this app?' $installer
        Press-HubControl $choice $installer
        if($choice -eq 'Cancel'){
            Assert-HubInstalled "$work\earlier.apk"
            Write-Output 'Cancel kept the original APK.'
        }
    }
    $null=Find-HubControl 'App installed.' $installer
    Assert-HubInstalled $apk
    Press-HubControl 'Open' $installer
    Press-HubControl 'About & updates'
    if((Find-HubControl $daily '^bot\.tugboat\.hub$').checked -ne 'true'){throw 'Update choice was lost.'}
    Press-HubControl $daily
    Press-HubControl 'Close'
    Write-Output 'Verified the update prompt, APK bytes, restart and saved update preference.'
}
