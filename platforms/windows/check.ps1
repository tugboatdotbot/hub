# Run under Windows PowerShell 5.1 so the runtime matches the installed app.
param([Parameter(Mandatory=$true)][string]$Installer,[string]$PriorBundle,[string]$ModelFile)
$ErrorActionPreference='Stop'
$Installer=(Resolve-Path -LiteralPath $Installer).Path
$lab=Join-Path ([IO.Path]::GetDirectoryName($Installer)) ('test-'+[Guid]::NewGuid().ToString('N').Substring(0,8))
$menu=Join-Path $lab 'Test shortcut.lnk'
New-Item -ItemType Directory -Path $lab | Out-Null
$env:LOCALAPPDATA=Join-Path $lab 'user'
$env:Path="$env:WINDIR\System32;$env:WINDIR"
$env:HUB_LOOPBACK_ONLY='1'
$env:HUB_HOME_PORT=[string](Get-Random -Minimum 31000 -Maximum 41000)
$null=[Reflection.Assembly]::LoadFrom($Installer)
$programs=Join-Path $lab 'Programs'
$app=[Tugboat.Setup]::Extract($programs)
[Tugboat.Setup]::Shortcut($app,$menu)
$link=(New-Object -ComObject WScript.Shell).CreateShortcut($menu)
if($link.TargetPath -ne $app){throw 'Invalid shortcut'}
$folder=[IO.Path]::GetDirectoryName($app)
$null=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes($app))
$dialog=[Tugboat.HomeWindow]::new()
try{
  $dialog.ShowInTaskbar=$false
  $dialog.Opacity=0
  $dialog.Show()
  [Windows.Forms.Application]::DoEvents()
  $image=[Drawing.Bitmap]::new($dialog.Width,$dialog.Height)
  $dialog.DrawToBitmap($image,[Drawing.Rectangle]::new(0,0,$image.Width,$image.Height))
  $image.Save((Join-Path $lab 'window.jpg'),[Drawing.Imaging.ImageFormat]::Jpeg)
  $image.Dispose()
}finally{$dialog.Dispose()}
function Invoke-HubTrialRequest([string]$Action,$Parameters=@{}){
  $body=ConvertTo-Json -InputObject @{action=$Action;params=$Parameters} -Compress
  $answer=Invoke-RestMethod -Method Post -Uri "$origin/api/hub" -ContentType 'application/json' -Headers @{'Origin'=$origin;'X-Meadow-Token'=$token} -Body $body
  if(!$answer.ok){throw 'Expected a successful response'}
  return $answer.result
}
foreach($mode in @('new','sample','resume')){
  $server=[Tugboat.Host]::new()
  try{
    $url=$server.Start($folder,($mode -eq 'sample'),$false,$true)
    $origin=$url.Replace('/hub','')
    $page=Invoke-WebRequest -UseBasicParsing -Uri $url
    if(!$page.Content.Contains("HUB_VOICE_LOCKED = true")){throw 'Voice must remain local if the model is absent'}
    $token=[regex]::Match($page.Content,'window.MEADOW_TOKEN = "([\w-]+)"').Groups[1].Value
    if(!$token){throw 'Missing home token'}
    $info=Invoke-HubTrialRequest 'home'
    $history=Invoke-HubTrialRequest 'history'
    if(!$history.notes[0].title.StartsWith(('v'+$info.version+' '))){throw 'Missing changelog'}
    if($mode -eq 'new'){
      if($info.tasks.Count -ne 0 -or $info.setup.paired){throw 'The installer must start with an empty local home'}
      $null=Invoke-HubTrialRequest 'add' @{requestId='first-windows-task';text='Check the basil'}
      $other=[Tugboat.Host]::new()
      $port=$env:HUB_HOME_PORT
      try{
        $env:HUB_HOME_PORT=[string]([int]$port+8)
        $null=$other.Start($folder,$false,$false,$true)
        throw 'Duplicate home was allowed'
      }catch{
        if($_.Exception.GetBaseException().Message -notlike '*saved home is already open*'){throw}
        Write-Output 'Verified duplicate launch warning'
      }finally{$other.Dispose();$env:HUB_HOME_PORT=$port}
    }elseif($mode -eq 'sample'){
      if(!$info.demo -or 'Check the basil' -in $info.tasks.text){throw 'Sample contains private data'}
    }elseif($info.tasks[0].text -ne 'Check the basil'){throw 'Saved household missing after restart'}
    Write-Output ("Verified "+$mode+" on "+$info.version)
  }finally{$server.Dispose()}
  if($mode -eq 'new' -and [Tugboat.Setup]::Extract($programs) -ne $app){throw 'Reinstall path changed'}
}
# Exercise the graphical launcher's choices in this disposable profile.
# The encrypted listener binds only to loopback, even in the linked case.
function Assert-HubLaunchChoices([bool]$Linked,[bool]$Offline){
  $choices=[Tugboat.HomeChoices]::Load()
  if($choices.Linked -ne $Linked -or $choices.Offline -ne $Offline){throw 'Incorrect saved launcher choices'}
  $nextWindow=[Tugboat.HomeWindow]::new()
  try {
    $boxes=@($nextWindow.Controls|Where-Object {$_ -is [System.Windows.Forms.CheckBox]})
    $link=@($boxes|Where-Object {$_.Text -like 'Allow encrypted*'})
    $skip=@($boxes|Where-Object {$_.Text -like 'Skip weather*'})
    if($link.Count -ne 1 -or $skip.Count -ne 1 -or $link[0].Checked -ne $Linked -or $skip[0].Checked -ne $Offline){
      throw 'The next launcher window disagrees with the saved choices'
    }
  } finally {$nextWindow.Dispose()}
}
Assert-HubLaunchChoices $false $true
foreach($mode in @('allow','sample','sign-in','disable')){
  $server=[Tugboat.Host]::new()
  try{
    $next=[Tugboat.HomeChoices]::Load()
    $linked=($mode -eq 'allow' -or ($mode -eq 'sign-in' -and $next.Linked))
    $url=$server.Start($folder,($mode -eq 'sample'),$linked,($mode -ne 'sample' -and $next.Offline))
    if($mode -ne 'sample'){
      $origin=$url.Replace('/hub','')
      $page=Invoke-WebRequest -UseBasicParsing -Uri $url
      $token=[regex]::Match($page.Content,'window.MEADOW_TOKEN = "([\w-]+)"').Groups[1].Value
      $info=Invoke-HubTrialRequest 'home'
      if($info.setup.encrypted -ne $linked -or $info.setup.weather){throw "Incorrect active launch mode $mode"}
    }
  }finally{$server.Dispose()}
  Assert-HubLaunchChoices ($mode -ne 'disable') $true
}
$choicesFile=Join-Path $env:LOCALAPPDATA 'Tugboat Hub\Home\windows-launch.txt'
[IO.File]::WriteAllText($choicesFile,'incomplete')
Assert-HubLaunchChoices $false $true
[IO.File]::WriteAllText($choicesFile,'computer-offline')
Write-Output 'Verified desktop linked restart, sample isolation, disabling, and malformed settings'

& "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "$PSScriptRoot\check-launcher.ps1" -Bundle $folder
if($LASTEXITCODE){throw 'Desktop launcher checks failed.'}

# An earlier verified package, staged separately. An invalid replacement
# must leave the selected Start menu target untouched.
if(!(Test-Path -LiteralPath "$folder\runtime\whisper\files.json")){throw 'Missing runtime'}
$old=Join-Path $programs '0000000000000001'
$bad=Join-Path $programs '0000000000000002'
if(!$PriorBundle){$PriorBundle=$folder}
Copy-Item -LiteralPath $PriorBundle -Destination $old -Recurse
New-Item -ItemType Directory -Path $bad | Out-Null
Copy-Item -LiteralPath $app -Destination $bad
$older=Join-Path $old 'Tugboat Hub.exe'
[Tugboat.Setup]::Activate($programs,$menu,$older) | Out-Null
try{
  [Tugboat.Setup]::Activate($programs,$menu,(Join-Path $bad 'Tugboat Hub.exe')) | Out-Null
  throw 'Incomplete replacement accepted'
}catch{
  if($_.Exception.GetBaseException().Message -notmatch 'Incomplete home package'){throw}
}
if((New-Object -ComObject WScript.Shell).CreateShortcut($menu).TargetPath -ne $older){throw 'Wrong target after failed activation'}
try {
  [Tugboat.Setup]::Activate($programs,$menu,$app) | Out-Null
} catch {
  if((New-Object -ComObject WScript.Shell).CreateShortcut($menu).TargetPath -ne $older){throw 'A rejected update changed the previous shortcut'}
  Write-Output 'Verified the previous version remains selected after rejected update'
  throw
}
$locked=[IO.File]::Open($menu,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try{
  try{
    [Tugboat.Setup]::Restore($programs,$menu) | Out-Null
    throw 'Switched a locked shortcut'
  }catch{if($_.Exception.GetBaseException() -isnot [IO.IOException]){throw}}
}finally{$locked.Dispose()}
if((New-Object -ComObject WScript.Shell).CreateShortcut($menu).TargetPath -ne $app){throw 'Locked switch changed the launcher'}
if([Tugboat.Setup]::Restore($programs,$menu) -ne $older){throw 'Rollback target'}
Write-Output 'Verified a locked switch preserves the active and rollback shortcuts'
if((New-Object -ComObject WScript.Shell).CreateShortcut($menu).TargetPath -ne $older){throw 'Rollback shortcut'}
if([Tugboat.Setup]::Restore($programs,$menu) -ne $app){throw 'Rollback did not retain both builds'}
Write-Output 'Verified switch, rejection of an incomplete build and restore in both directions'
if ($PriorBundle) {
  foreach($stage in @($old,$folder)){
    $server=[Tugboat.Host]::new()
    try{
      $url=$server.Start($stage,$false,$false,$true)
      $origin=$url.Replace('/hub','')
      $page=Invoke-WebRequest -UseBasicParsing -Uri $url
      $token=[regex]::Match($page.Content,'window.MEADOW_TOKEN = "([\w-]+)"').Groups[1].Value
      $info=Invoke-HubTrialRequest 'home'
      if($info.tasks[0].text -ne 'Check the basil'){throw 'Lost a saved household task'}
      Write-Output ('Saved home verified across versions on '+$info.version)
    }finally{$server.Dispose()}
  }
}
if($ModelFile){
  $legacy=Join-Path $env:LOCALAPPDATA 'crew-kit-tools\whisper\models'
  New-Item -ItemType Directory -Path $legacy -Force | Out-Null
  Copy-Item -LiteralPath $ModelFile -Destination (Join-Path $legacy 'ggml-small.bin')
  $none=[Threading.CancellationToken]::None
  $result=[Tugboat.PackageTools]::Run($folder,'tools/voice.mjs install --offline',$null,$none)
  if(!$result.StartsWith('Local speech ready')){throw 'Voice setup failed'}
  # Simulate the personal tools going away in the disposable test profile.
  Rename-Item -LiteralPath $legacy -NewName 'inactive'
  $model=Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Tugboat\Models') -Filter '*.bin' | Select-Object -First 1
  if(!$model -or $model.Length -ne 487601967){throw 'Check the shared model'}
  $result=[Tugboat.PackageTools]::Run($folder,'tools/voice.mjs status',$null,$none)
  if(!$result.StartsWith('Local speech ready')){throw 'Voice depended on another product'}
  $server=[Tugboat.Host]::new()
  try{
    $url=$server.Start($folder,$true,$false,$true)
    if(!(Invoke-WebRequest -UseBasicParsing -Uri $url).Content.Contains('HUB_LOCAL_SPEECH = true')){throw 'Desktop speech unavailable'}
  }finally{$server.Dispose()}
  Write-Output 'Verified offline voice setup and restart without personal tools'
}
$setupDialog=[Tugboat.Setup]::Dialog()
try{
  $setupDialog.ShowInTaskbar=$false
  $setupDialog.Opacity=0
  $setupDialog.Show()
  [Windows.Forms.Application]::DoEvents()
  $image=[Drawing.Bitmap]::new($setupDialog.Width,$setupDialog.Height)
  $setupDialog.DrawToBitmap($image,[Drawing.Rectangle]::new(0,0,$image.Width,$image.Height))
  $image.Save((Join-Path $lab 'setup.jpg'),[Drawing.Imaging.ImageFormat]::Jpeg)
  $image.Dispose()
}finally{$setupDialog.Dispose()}

# Only an isolated test installation is removed. Data is deliberately elsewhere.
if(!$programs.StartsWith($lab+'\') -or !$menu.StartsWith($lab+'\')){throw 'Test path changed'}
[Tugboat.Setup]::Remove($programs,$menu)
if((Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $menu)){throw 'Application or shortcut still installed'}
if(!(Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Tugboat Hub\Home\household.sqlite3'))){throw 'Removal touched a saved home'}
if($ModelFile -and !(Test-Path -LiteralPath $model.FullName)){throw 'Uninstall deleted a shared resource'}
Write-Output "Verified removal with saved data retained. $lab"
