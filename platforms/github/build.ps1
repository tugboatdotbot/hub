# Local builds only. No GitHub login or publishing. PowerShell 7.
param([Parameter(Mandatory)][string]$Keys,
      [ValidateSet('both','android','windows')][string]$Platform='both',
      [string]$SigningThumbprint,[switch]$Still,[SecureString]$Passphrase)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
if($PWD.Path -ne $root){throw 'Run in the Hub repository root.'}
if((git status --porcelain) -or $LASTEXITCODE){throw 'Start with a clean commit including the reviewed public identity.'}
$Keys=(Resolve-Path -LiteralPath $Keys).Path
if($Keys.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Keep private keys outside Hub.'}
$identity=Get-Content "$PSScriptRoot\identity.json" -Raw | ConvertFrom-Json
$version=(Get-Content src\version.json -Raw | ConvertFrom-Json).version
if($Platform -ne 'android'){
    if($SigningThumbprint -notmatch '^[0-9a-fA-F]{40}$'){throw 'Supply the Windows code signing certificate thumbprint.'}
    $cert=Get-Item -LiteralPath "Cert:\CurrentUser\My\$SigningThumbprint"
    if(!$cert.HasPrivateKey -or $cert.NotAfter -le [DateTime]::Now){throw 'Connect your Windows signing identity.'}
}
$work=Join-Path $root ('build\github\'+[Guid]::NewGuid().ToString('N').Substring(0,12))
New-Item -ItemType Directory -Path "$work\packages" | Out-Null
node "$PSScriptRoot\release.mjs" prepare $work $Platform
if($LASTEXITCODE){throw 'Could not prepare channels.'}
if($Platform -ne 'android'){
    $exe=& "$root\platforms\windows\build.ps1" -SigningThumbprint $SigningThumbprint -Channel "$work\windows.json" -Still:$Still | Select-Object -Last 1
    $signature=Get-AuthenticodeSignature -LiteralPath $exe
    if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $SigningThumbprint){throw 'Check the Windows publisher.'}
    & "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "$root\platforms\windows\check.ps1" -Installer $exe
    if($LASTEXITCODE){throw 'The signed Setup test failed.'}
    Copy-Item -LiteralPath $exe -Destination "$work\packages"
}
$pass=if($Passphrase){$Passphrase.Copy()}else{Read-Host 'Unlock the offline Hub signing identity' -AsSecureString}
try{
    if($Platform -ne 'windows'){
        $env:HUB_APK_PASSWORD=[Net.NetworkCredential]::new('',$pass).Password
        try{
            $apk=& "$root\platforms\android\build.ps1" -DirectChannel "$work\android.json" -DirectStore "$Keys\android.p12" | Select-Object -Last 1
        }finally{$env:HUB_APK_PASSWORD=$null}
        $verify=& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --print-certs $apk
        if($LASTEXITCODE -or !($verify -contains ("Signer #1 certificate SHA-256 digest: "+$identity.androidCertificate)) -or ($verify -match 'Signer #2 certificate')){
            throw 'The APK does not match the pinned Android signing certificate.'
        }
        Copy-Item -LiteralPath $apk -Destination "$work\packages"
    }
    if((git status --porcelain) -or $LASTEXITCODE){throw 'Source changed during packaging.'}
    $env:HUB_KEY_PASSWORD=[Net.NetworkCredential]::new('',$pass).Password
    node "$PSScriptRoot\release.mjs" sign $work $Platform $Keys
    if($LASTEXITCODE){throw 'Release signing failed.'}
}finally{
    $env:HUB_KEY_PASSWORD=$null
    $pass.Dispose()
}
node "$PSScriptRoot\release.mjs" verify $work
if($LASTEXITCODE){throw 'The signed files did not pass verification.'}
Write-Output "Review $work for Hub $version. No upload was made."
