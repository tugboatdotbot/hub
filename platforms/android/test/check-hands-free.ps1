# Only a disposable HubLocal emulator, launched without audio. Requires a
# preview with a test tablet home, currently on the wall with listening off.
param([Parameter(Mandatory)][string]$Emulator,[Parameter(Mandatory)][string]$Apk,[switch]$OfflineDemo)
$ErrorActionPreference='Stop'
$adb=Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
$pkg='org.tugboathub.preview'
$serial=$Emulator
$app=(Resolve-Path -LiteralPath $Apk).Path
if($serial -notmatch '^emulator-\d+$' -or
   ((& $adb -s $serial emu avd name|Select-Object -First 1) -notmatch '^HubLocal')){
    throw 'Use a disposable HubLocal emulator only.'
}
function Invoke-Tablet {
 & $adb -s $serial @args
 if($LASTEXITCODE){throw 'Emulator command failed'}
}

function Get-TabletUI {
 # The accessibility tree can be briefly absent during a process restart.
 for($i=0;$i -lt 4;$i++){
  $content=(Invoke-Tablet exec-out uiautomator dump /dev/tty) -join ''
  $start=$content.IndexOf('<?xml')
  $end=$content.IndexOf('</hierarchy>')
  if($start -ge 0 -and $end -gt $start){
   [xml]$tree=$content.Substring($start,$end+12-$start)
   return $tree.SelectNodes('//node')
  }
  Start-Sleep -Milliseconds 750
 }
 throw 'No accessible layout after restart'
}
function Tap-Control($control){
 if($null -eq $control -or $control.enabled -ne 'true' -or $control.bounds -notmatch '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$'){throw 'No safe control'}
 $cx=[int](([int]$Matches[1]+[int]$Matches[3])/2)
 $cy=[int](([int]$Matches[2]+[int]$Matches[4])/2)
 Invoke-Tablet shell input tap $cx $cy
 Start-Sleep -Milliseconds 520
}

function Read-HubScreen {
 $list=Get-TabletUI
 return @($list|Where-Object {$_.package -eq $pkg})
}
function Select-HubItem([string]$pattern){
 $nodes=Read-HubScreen
 $buttons=@($nodes|Where-Object { $_.text -match $pattern })
 if($buttons.Count -ne 1){throw "Expected one Hub item matching $pattern"}
 Tap-Control $buttons[0]
}

function Confirm-HubChoices([bool]$talk,[bool]$resume){
 $nodes=Read-HubScreen
 $keep=@($nodes | Where-Object { $_.class -eq 'android.widget.CheckBox' -and $_.text -match '^Keep talking' })
 $remember=@($nodes | Where-Object { $_.class -eq 'android.widget.CheckBox' -and $_.text -match '^Resume when Hub opens' })
 if($keep.Count -ne 1 -or $remember.Count -ne 1){throw 'Cannot identify voice options'}
 if(($keep[0].checked -eq 'true') -ne $talk){Tap-Control $keep[0]}
 if(($remember[0].checked -eq 'true') -ne $resume){Tap-Control $remember[0]}
 $nodes=Read-HubScreen
 $keep=$nodes|Where-Object { $_.text -match '^Keep talking' }
 $remember=$nodes|Where-Object { $_.text -match '^Resume when Hub opens' }
 if(!$keep -or !$remember -or (($keep.checked -eq 'true') -ne $talk) -or (($remember.checked -eq 'true') -ne $resume)){throw 'Check voice choices again'}
 "Verified Keep talking = $talk, Resume when Hub opens = $resume"
 $listen=@($nodes | Where-Object { $_.class -eq 'android.widget.Button' -and $_.text -eq 'Listen' })
 if($listen.Count -ne 1){throw 'Cannot identify Listen button'}
 Tap-Control $listen[0]
}

function Assert-HubMode([string]$mode) {
 $watch=[Diagnostics.Stopwatch]::StartNew()
 do{
  Start-Sleep -Milliseconds 900
  $screen=Read-HubScreen
  $listening=($screen|Where-Object {$_.text -match '^Listening for Hey Tugboat'}).text
  $menu=$screen|Where-Object { $_.text -match '^(Tablet )?Menu( •)?$' }
  $idle=$screen|Where-Object { $_.text -eq 'Speak' }
  if($mode -eq 'off' -and $idle -and $menu -and !$listening){
    Start-Sleep -Seconds 4
    $screen=Read-HubScreen
    if(($screen|Where-Object {$_.text -eq 'Speak'}) -and !((Invoke-Tablet shell cmd appops get $pkg RECORD_AUDIO) -match 'running')){ "Passed idle, microphone off"; return }
  }elseif($mode -ne 'off' -and $menu -and $listening -and (($mode -eq 'talk') -eq ($listening -match 'Keep talking on'))){
    "Passed listening mode $mode";return
  }
 }while($watch.Elapsed.TotalSeconds -lt 22)
 throw "Waiting for mode $mode failed"
}
function Restart-HubTest {
 Invoke-Tablet shell am force-stop $pkg
 Invoke-Tablet shell am start -n "$pkg/.HubActivity" | Out-Null
 Start-Sleep -Seconds 3
}
function Select-HubHandsFree([bool]$talk,[bool]$resume) {
 Select-HubItem '^(Tablet )?Menu( •)?$'
 Select-HubItem '^Listen for Hey Tugboat$'
 Confirm-HubChoices $talk $resume
}

Invoke-Tablet shell pm grant $pkg android.permission.RECORD_AUDIO
Restart-HubTest
Assert-HubMode 'off'
Select-HubHandsFree $true $true
Assert-HubMode 'talk'
if($OfflineDemo){
 if((Invoke-Tablet shell settings get global airplane_mode_on) -ne '1' -or
    (Invoke-Tablet shell ip route | Select-String '^default ')){
   throw 'Test the demo in airplane mode with Wi-Fi off.'
 }
 Select-HubItem '^(Tablet )?Menu( •)?$'
 Select-HubItem '^Offline demo$'
 Select-HubItem '^Start demo$'
 function Assert-DemoHome {
  Assert-HubMode 'off'
  $nodes=Read-HubScreen
  if(!($nodes|Where-Object {$_.text -eq 'Offline demo'}) -or
     !($nodes|Where-Object {$_.text -eq 'Shopping 3'})){throw 'Not the example household'}
 }
 Assert-DemoHome
 Select-HubItem '^Today$'
 Select-HubItem '^Porch · Off$'
 if(!(Read-HubScreen|Where-Object {$_.text -eq 'Porch · On'})){throw 'Demo light did not switch on'}
 Select-HubItem '^(Tablet )?Menu( •)?$'
 Select-HubItem '^Reset demo$'
 Select-HubItem '^Reset demo$'
 Assert-DemoHome
 Select-HubItem '^Today$'
 if(!(Read-HubScreen|Where-Object {$_.text -eq 'Porch · Off'})){throw 'Demo changes not reset'}
 Restart-HubTest
 Assert-DemoHome
 Select-HubItem '^(Tablet )?Menu( •)?$'
 Select-HubItem '^Exit demo$'
 Select-HubItem '^Exit demo$'
 Assert-HubMode 'talk'
 if(Read-HubScreen|Where-Object {$_.text -eq 'Offline demo'}){throw 'Expected the saved home'}
 Select-HubItem '^Stop$'
 Assert-HubMode 'off'
 'Offline demo, reset, restart, exit and listening preference checks passed.'
 return
}
Restart-HubTest
Assert-HubMode 'talk'
Invoke-Tablet shell input keyevent KEYCODE_HOME
Start-Sleep -Seconds 2
if((Invoke-Tablet shell cmd appops get $pkg RECORD_AUDIO) -match 'running'){throw 'Microphone still running in background'}
'Passed background pause'
Invoke-Tablet shell am start -n "$pkg/.HubActivity" | Out-Null
Assert-HubMode 'talk'
Invoke-Tablet install --no-incremental -r $app
Restart-HubTest
Assert-HubMode 'talk'
Invoke-Tablet shell pm revoke $pkg android.permission.RECORD_AUDIO
Restart-HubTest
Assert-HubMode 'off'
Invoke-Tablet shell pm grant $pkg android.permission.RECORD_AUDIO
Restart-HubTest
Assert-HubMode 'talk'
Select-HubItem '^Stop$'
Restart-HubTest
Assert-HubMode 'off'
Select-HubHandsFree $false $true
Assert-HubMode 'wake'
Restart-HubTest
Assert-HubMode 'wake'
Select-HubItem '^(Tablet )?Menu( •)?$'
Select-HubItem '^Stop listening$'
Restart-HubTest
Assert-HubMode 'off'
Select-HubHandsFree $true $false
Assert-HubMode 'talk'
Restart-HubTest
Assert-HubMode 'off'
'Hands-free persistence checks passed.'
