# One-time, offline owner action in PowerShell 7. Use a new private folder.
param([Parameter(Mandatory)][string]$Directory,[SecureString]$Passphrase)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$path=[IO.Path]::GetFullPath($Directory,$PWD.Path)
if($path.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $path)){
    throw 'Use a new directory outside this checkout. Never overwrite a signing identity.'
}
if(!(Test-Path "$env:JAVA_HOME\bin\keytool.exe")){throw 'Set JAVA_HOME to JDK 21.'}
if($Passphrase){
    $secret=$Passphrase.Copy()
    $confirm=$Passphrase.Copy()
}else{
    $secret=Read-Host 'New signing backup passphrase (at least 16 characters)' -AsSecureString
    $confirm=Read-Host 'Repeat passphrase' -AsSecureString
}
try{
    $env:HUB_KEY_PASSWORD=[Net.NetworkCredential]::new('',$secret).Password
    if($secret.Length -lt 16 -or $env:HUB_KEY_PASSWORD -cne [Net.NetworkCredential]::new('',$confirm).Password){throw 'Passwords must match and be at least 16 characters.'}
    New-Item -ItemType Directory -Path $path | Out-Null
    & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -alias hub -keystore "$path\android.p12" -storetype PKCS12 -storepass:env HUB_KEY_PASSWORD -keyalg RSA -keysize 4096 -validity 14600 -dname 'CN=Tugboat Hub'
    if($LASTEXITCODE){throw 'Android signing key creation failed.'}
    & "$env:JAVA_HOME\bin\keytool.exe" -exportcert -alias hub -keystore "$path\android.p12" -storepass:env HUB_KEY_PASSWORD -file "$path\android.cer"
    if($LASTEXITCODE){throw 'Certificate export failed.'}
    node "$PSScriptRoot\identity.mjs" $path
    if($LASTEXITCODE){throw 'Update key creation failed.'}
    Write-Output 'Keep two offline copies and the passphrase separately. Review and copy only identity.json to platforms/github/.'
}finally{
    $env:HUB_KEY_PASSWORD=$null
    $secret.Dispose()
    $confirm.Dispose()
}
