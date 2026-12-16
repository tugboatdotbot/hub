# Only refresh the signed indexes for a previously verified package.
param([Parameter(Mandatory)][string]$Work,[Parameter(Mandatory)][string]$Keys,[SecureString]$Passphrase)
$ErrorActionPreference='Stop'
$pass=if($Passphrase){$Passphrase.Copy()}else{Read-Host 'Unlock the offline Hub update key' -AsSecureString}
try{
    $env:HUB_KEY_PASSWORD=[Net.NetworkCredential]::new('',$pass).Password
    node "$PSScriptRoot\release.mjs" renew $Work $Keys
    if($LASTEXITCODE){throw 'Update renewal failed.'}
}finally{
    $env:HUB_KEY_PASSWORD=$null
    $pass.Dispose()
}
node "$PSScriptRoot\release.mjs" promote $Work
if($LASTEXITCODE){throw 'Could not verify the published files.'}
