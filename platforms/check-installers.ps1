# Run from the project root on Windows. Local test builds only. No installer
# is registered on the developer's PC and no Android device is contacted.
param([Parameter(Mandatory)][string]$MakeAppx,
      [Parameter(Mandatory)][string]$BundleTool,
      [switch]$Still)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if((Get-Location).Path -ne $root){throw 'Run from the Hub repository root.'}
$review=Join-Path $root ('build\review\'+[Guid]::NewGuid().ToString('N').Substring(0,10))
New-Item -ItemType Directory -Path $review | Out-Null
$version=(Get-Content src\version.json -Raw | ConvertFrom-Json).version
$report=[ordered]@{
    version=$version
    commit=(git rev-parse HEAD)
    dirty=[bool](git status --porcelain)
    scope='Local test packages only. No distribution signature or store submission.'
    files=@()
    checks=[ordered]@{}
}
$failures=@()
function Save-HubReport {
    [IO.File]::WriteAllText("$review\checks.json",($report | ConvertTo-Json -Depth 5))
}
function Add-HubArtifact([string]$Original){
    $file=Get-Item -LiteralPath $Original
    if(!$file.Name.StartsWith("Tugboat-Hub-$version-") -or $file.Extension -notin '.apk','.aab','.zip','.exe','.msix'){
        throw 'Unexpected package name.'
    }
    $hash=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $report.files+=@([ordered]@{path=$file.FullName.Substring($root.Length+1).Replace('\','/');bytes=$file.Length;sha256=$hash})
    Save-HubReport
}
function Test-HubStage([string]$Name,[scriptblock]$Check){
    Write-Host "Checking $Name"
    $log=Join-Path $review "$Name.log"
    try{
        & $Check *> $log
        if($LASTEXITCODE){throw "Exit $LASTEXITCODE"}
        $report.checks[$Name]='passed'
    }catch{
        $report.checks[$Name]='failed'
        $script:failures+=$Name
        Add-Content -LiteralPath $log -Value $_.Exception.Message
        Write-Warning "See $log"
    }
    Save-HubReport
}
Write-Output "Local check record $review"
$ps=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$windows=& "$PSScriptRoot\windows\store.ps1" -MakeAppx $MakeAppx -Still:$Still | Select-Object -Last 1
$dir=Split-Path -Parent $windows
$installer=Join-Path $dir "Tugboat-Hub-$version-Setup.exe"
$zip=Join-Path $dir "Tugboat-Hub-$version-Windows-x64.zip"
foreach($file in $windows,$installer,$zip){Add-HubArtifact $file}
$android=& "$PSScriptRoot\android\build.ps1" -BundleTool $BundleTool | Tee-Object -FilePath "$review\android-build.log" | Select-Object -Last 1
Add-HubArtifact $android
Add-HubArtifact ([IO.Path]::ChangeExtension($android,'aab'))
Test-HubStage 'transfer-and-updates' {
    & node --test tests\transfer.test.ts tests\desktop-update.test.ts tests\release-copy.test.ts
}
Test-HubStage 'portable' {
    Expand-Archive -LiteralPath $zip -DestinationPath "$review\portable"
    & node platforms\windows\check-portable.mjs "$review\portable\Tugboat Hub"
}
Test-HubStage 'desktop' {
    & $ps -NoProfile -NonInteractive -File "$PSScriptRoot\windows\check-launcher.ps1" -Bundle "$dir\app"
}
Test-HubStage 'android-splits' {
    $keystore=Join-Path $root 'build\android\local-preview.p12'
    $password=Join-Path $root 'build\android\local-preview.secret'
    $bundle=[IO.Path]::ChangeExtension($android,'aab')
    & "$env:JAVA_HOME\bin\java.exe" -jar $BundleTool build-apks "--bundle=$bundle" "--output=$review\devices.apks" "--ks=$keystore" '--ks-key-alias=preview' "--ks-pass=file:$password"
}
Test-HubStage 'setup' {
    & $ps -NoProfile -NonInteractive -File "$PSScriptRoot\windows\check.ps1" -Installer $installer
}
Write-Output "$review\checks.json"
if($failures.Count){throw "Incomplete local checks: $($failures -join ', '). Keep OS protections enabled."}
