# Windows PowerShell 7 from the root of a full clone. Never registers a home,
# creates a release, uploads an artifact or uses publisher keys. Only an explicit
# -Emulator can target a disposable HubLocal Android emulator.
[CmdletBinding(DefaultParameterSetName='Stores')]
param(
    [Parameter(Mandatory,ParameterSetName='Stores')][string]$MakeAppx,
    [Parameter(Mandatory,ParameterSetName='Stores')][string]$BundleTool,
    [Parameter(Mandatory,ParameterSetName='Preview')][switch]$Preview,
    [Parameter(ParameterSetName='Preview')][switch]$PortableOnly,
    [Parameter(ParameterSetName='Preview')][string]$SigningDirectory,
    [Parameter(ParameterSetName='Preview')][string]$NodeLicense,
    [Parameter(ParameterSetName='Preview')][ValidatePattern('^emulator-[0-9]+$')][string]$Emulator,
    [Parameter(ParameterSetName='Preview')][string]$BaseEnglishFile,
    [string]$PriorBundle,
    [string]$ModelFile,
    [switch]$Still
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if($PWD.Path -ne $root){throw 'Run from the Hub repository root.'}
$commit=git rev-parse HEAD
if($LASTEXITCODE -or !$commit){throw 'Use a full Git checkout.'}
$dirty=[bool](git status --porcelain)
if($LASTEXITCODE -or ($Preview -and $dirty)){throw 'Commit or set aside changes before preparing a preview.'}
$review=Join-Path $root ('build\review\'+[Guid]::NewGuid().ToString('N').Substring(0,10))
New-Item -ItemType Directory -Path $review | Out-Null
$version=(Get-Content src\version.json -Raw | ConvertFrom-Json).version
$report=[ordered]@{
    version=$version
    commit=$commit
    dirty=$dirty
    scope='Local test packages only. No distribution signature or store submission.'
    state='incomplete'
    files=@()
    checks=[ordered]@{}
    upgradeFrom=$null
    speech=[bool]$ModelFile
}
$failures=@()
function Save-HubReport {
    [IO.File]::WriteAllText("$review\checks.json",($report | ConvertTo-Json -Depth 5))
    $summary=@(
        "## Hub $version · test packages · $($report.state)"
        "Commit $commit"
        ''
        $report.scope
        ''
        '| Check | Result |'
        '| --- | --- |'
        foreach($check in $report.checks.GetEnumerator()){"| $($check.Key) | $($check.Value) |"}
        ''
        if($report.checks['portable'] -eq 'passed'){
            if($report.upgradeFrom){"Windows upgrade and rollback from $($report.upgradeFrom)."}else{'No earlier Windows version supplied. Restart checked with the same build.'}
        }else{'Windows restart and upgrade checks incomplete.'}
        if(!$ModelFile){'Generated speech walkthrough omitted.'}
        if(!$BaseEnglishFile){'Fast English check omitted.'}
        if($PortableOnly){'Windows Setup and desktop launcher omitted.'}
        if($report.checks['android-update'] -eq 'passed'){
            'Android 16 emulator verified cancel, retry, installation and preferences using a simulated earlier version and a disposable signing key.'
        }else{'Android installation and updates still need a device or emulator check.'}
        ''
        '| Local package | Bytes | SHA-256 |'
        '| --- | ---: | --- |'
        foreach($file in $report.files){"| $([IO.Path]::GetFileName($file.path)) | $($file.bytes) | $($file.sha256) |"}
        ''
        'Public release requires separate signing, device checks and approval.'
    )
    [IO.File]::WriteAllLines("$review\checks.md",[string[]]$summary)
}
function Add-HubArtifact([string]$Original){
    $file=Get-Item -LiteralPath $Original
    if(!$file.FullName.StartsWith("$root\build\",[StringComparison]::OrdinalIgnoreCase) -or
       !$file.Name.StartsWith("Tugboat-Hub-$version-") -or $file.Extension -notin '.apk','.aab','.zip','.exe','.msix'){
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
        if($env:GITHUB_ACTIONS -eq 'true'){Get-Content -LiteralPath $log -Tail 12 | Write-Host}
    }
    Save-HubReport
}
Write-Output "Local check record $review"
$ps=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
Save-HubReport
try{
    if($PriorBundle){
        $PriorBundle=(Resolve-Path -LiteralPath $PriorBundle).Path
        $previous=(Get-Content "$PriorBundle\src\version.json" -Raw|ConvertFrom-Json).version
        & node --input-type=module -e "import {newer} from './tools/update.mjs';if(!newer(process.argv[1],process.argv[2]))process.exit(1)" $version $previous
        if($LASTEXITCODE){throw 'Supply an older extracted Hub ZIP.'}
        $report.upgradeFrom=$previous
    }
    if($BaseEnglishFile){
        if(!$ModelFile){throw 'Pass the Standard model with -ModelFile to compare both recognizers.'}
        $BaseEnglishFile=(Resolve-Path -LiteralPath $BaseEnglishFile).Path
    }
    if($ModelFile){$ModelFile=(Resolve-Path -LiteralPath $ModelFile).Path}
    Test-HubStage 'release-notes' {
        & node platforms/github/release.mjs notes
    }
    Test-HubStage 'release-and-transfer' {
        & node --test tests\transfer.test.ts tests\desktop-update.test.ts tests\release-copy.test.ts tests\github-channel.test.ts tests\github-release.test.ts
    }
    Test-HubStage 'windows-build' {
        $out=if($Preview){
            & "$PSScriptRoot\windows\build.ps1" -PortableOnly:$PortableOnly -NodeLicense $NodeLicense -Still:$Still
        }else{& "$PSScriptRoot\windows\store.ps1" -MakeAppx $MakeAppx -Still:$Still}
        $out
        $last=$out|Select-Object -Last 1
        $script:dir=Split-Path -Parent $last
        $script:zip=Join-Path $dir "Tugboat-Hub-$version-Windows-x64.zip"
        $script:installer=Join-Path $dir "Tugboat-Hub-$version-Setup.exe"
        Add-HubArtifact $zip
        if(!$PortableOnly){Add-HubArtifact $installer}
        if(!$Preview){Add-HubArtifact $last}
    }
    Test-HubStage 'android-build' {
        $out=& "$PSScriptRoot\android\build.ps1" -BundleTool $BundleTool -SigningDirectory $SigningDirectory
        $out
        $script:android=$out|Select-Object -Last 1
        Add-HubArtifact $android
        if(!$Preview){Add-HubArtifact ([IO.Path]::ChangeExtension($android,'aab'))}
    }
    if($report.checks['windows-build'] -eq 'passed'){
        Test-HubStage 'portable' {
            Expand-Archive -LiteralPath $zip -DestinationPath "$review\portable"
            $params=@("$review\portable\Tugboat Hub")
            if($ModelFile){$params=@('--speak',$params[0],$ModelFile)}
            if($PriorBundle){$params+=$PriorBundle}
            if($BaseEnglishFile){$params+=@('--base-english',$BaseEnglishFile)}
            & node platforms\windows\check-portable.mjs @params
        }
        if(!$PortableOnly){
            Test-HubStage 'desktop' {
                & $ps -NoProfile -NonInteractive -File "$PSScriptRoot\windows\check-launcher.ps1" -Bundle "$dir\app"
            }
            Test-HubStage 'setup' {
                $params=@('-Installer',$installer)
                if($ModelFile){$params+=@('-ModelFile',$ModelFile)}
                & $ps -NoProfile -NonInteractive -File "$PSScriptRoot\windows\check.ps1" @params
            }
        }
    }
    if($Emulator -and $report.checks['android-build'] -eq 'passed'){
        Test-HubStage 'android-update' {
            & "$PSScriptRoot\android\test\check-direct.ps1" -Emulator $Emulator -Exercise
        }
    }
    if(!$Preview -and $report.checks['android-build'] -eq 'passed'){
        Test-HubStage 'android-splits' {
            $keystore=Join-Path $root 'build\android\local-preview.p12'
            $password=Join-Path $root 'build\android\local-preview.secret'
            $bundle=[IO.Path]::ChangeExtension($android,'aab')
            & "$env:JAVA_HOME\bin\java.exe" -jar $BundleTool build-apks "--bundle=$bundle" "--output=$review\devices.apks" "--ks=$keystore" '--ks-key-alias=preview' "--ks-pass=file:$password"
        }
    }
    if($failures.Count){throw "Incomplete local checks: $($failures -join ', '). Keep OS protections enabled."}
    if($Preview){
        if((git rev-parse HEAD) -ne $commit -or $LASTEXITCODE -or (git status --porcelain) -or $LASTEXITCODE){throw 'Source changed during the build.'}
        $ready=Join-Path $review 'preview'
        New-Item -ItemType Directory -Path $ready|Out-Null
        foreach($file in $report.files){
            $copy=Copy-Item -LiteralPath (Join-Path $root $file.path) -Destination $ready -PassThru
            if((Get-FileHash -LiteralPath $copy.FullName).Hash -ne $file.sha256){throw 'Package changed before staging.'}
        }
        Write-Output "Test copies only $ready"
    }
    $report.state='passed'
}finally{
    if($report.state -ne 'passed'){$report.state='failed'}
    Save-HubReport
    Write-Output "$review\checks.md"
    if($env:GITHUB_STEP_SUMMARY){Get-Content -LiteralPath "$review\checks.md" | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY}
}
