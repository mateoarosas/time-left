# The floating bar: one row per T3 Code chat, drawn from the small files hooks/event.mjs keeps.
# It shows only while T3 Code is the window in front. Everything stays on this PC.
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$Root = if ($env:TIME_LEFT_T3_HOME) { $env:TIME_LEFT_T3_HOME } else { Join-Path $HOME '.time-left-t3' }
$Chats = Join-Path $Root 'chats'; $null = New-Item -ItemType Directory -Force $Chats
$AlwaysShow = [bool]$env:TIME_LEFT_T3_ALWAYS

$isFirst = $false
$sha = [BitConverter]::ToString([Security.Cryptography.MD5]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($Root.ToLower())))
$mutex = New-Object Threading.Mutex($true, "time-left-t3-$sha", [ref]$isFirst)
if (-not $isFirst) { exit }

Add-Type -Namespace TL -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
[DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
'@

# ---- small helpers ----
function Get-Now { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Read-JsonFile($path) { try { [IO.File]::ReadAllText($path) | ConvertFrom-Json } catch { $null } }
function Format-Clock([double]$ms) {
  $s = [Math]::Max(0, [Math]::Floor($ms / 1000))
  if ($s -ge 3600) { return '{0}h {1}m' -f [Math]::Floor($s / 3600), [Math]::Floor(($s % 3600) / 60) }
  if ($s -lt 60) { return "${s}s" }
  '{0}m {1}s' -f [Math]::Floor($s / 60), ($s % 60)
}
function Format-Amount([double]$ms) { $m = [Math]::Round($ms / 60000); if ($m -lt 1) { 'under a minute' } else { "about $m min" } }
function Format-Left([double]$ms) { if ($ms -lt 45000) { 'under a minute' } else { '~{0} min left' -f [Math]::Round($ms / 60000) } }
function New-Brush($hex) { $b = (New-Object Windows.Media.BrushConverter).ConvertFromString($hex); $b.Freeze(); $b }

$Late = 'Running a bit behind, boss. Traffic.', 'Found something behind the wall. Gonna need a bit longer.', 'Whoever worked on this before me, I tell ya.', 'Just gotta run back to the truck.', 'Almost done. For real this time.'
# Rough lengths of real turns, used until this PC has its own.
$TypicalTurns = 3, 8, 16, 30, 52, 110, 247, 450, 701, 1200 | ForEach-Object { $_ * 1000 }

# What one chat's row says right now.
function Get-View($chat, [double]$now, $turns) {
  $elapsed = $now - $chat.startedAt
  if ($chat.doneAt) {
    $took = $chat.doneAt - $chat.startedAt
    if ($chat.failed) { return @{ phase = 'bad'; right = 'stopped'; line = "Hit an error after $(Format-Clock $took)."; value = 1 } }
    if (-not $chat.quote) { return @{ phase = 'done'; right = 'done'; line = "All done, boss. Took $(Format-Clock $took)."; value = 1 } }
    $joke = if ($took -gt $chat.quote * 1.25) { "All done. Let's not talk about the time." } elseif ($took -lt $chat.quote * 0.75) { "Done early. Don't get used to it." } else { 'Right on time. Write that down.' }
    return @{ phase = 'done'; right = 'done'; line = "$joke`nQuoted $(Format-Amount $chat.quote), took $(Format-Clock $took)"; value = 1 }
  }
  if ($chat.stoppedAt) { return @{ phase = 'bad'; right = 'stopped'; line = "Stopped after $(Format-Clock ($chat.stoppedAt - $chat.startedAt))."; value = 1 } }
  if ($chat.waitingSince) { return @{ phase = 'wait'; right = 'needs you'; line = "I'm just standing here, boss. ($(Format-Clock ($now - $chat.waitingSince)))"; value = 1 } }

  $s = $chat.steps
  if ($s) {
    if ($s.stepsLeft -eq 0) { return @{ phase = 'work'; right = 'wrapping up'; line = "Just cleaning up, boss.`nAll $($s.total) steps done, $(Format-Clock $elapsed) in"; value = 0.98 } }
    # One slow step can use up its own time, never that of steps not started yet.
    $left = [Math]::Max($s.perStep * $s.stepsLeft - ($now - $s.lastDoneAt), $s.perStep * [Math]::Max(1, $s.stepsLeft - 1))
    $joke = if (-not $chat.quote) { "Let me see what we're working with." } elseif ($elapsed -gt $chat.quote) { $Late[[int][Math]::Floor(($elapsed - $chat.quote) / 120000) % $Late.Count] } elseif ($s.stepsLeft -le 1) { 'Just cleaning up, boss.' } else { "Should be $(Format-Amount $chat.quote), boss." }
    $m = $left / 60000
    $range = if ($m -lt 0.75) { '' } else { ', likely {0}-{1} min' -f [Math]::Max(1, [Math]::Floor($m / 3)), [Math]::Ceiling($m * 2.5) }
    return @{ phase = 'work'; right = (Format-Left $left); line = "$joke`nStep $($s.step) of $($s.total), $(Format-Clock $elapsed) in$range"; value = $elapsed / ($elapsed + $left) }
  }
  # No steps to go by: how much longer did past turns that got this far take?
  $longer = @($turns | Where-Object { $_ -gt $elapsed } | Sort-Object)
  if ($longer.Count -lt 3) { return @{ phase = 'work'; right = (Format-Clock $elapsed); line = 'Longer than most. No promises on this one, boss.'; value = 0.9 } }
  $left = $longer[[Math]::Floor($longer.Count / 2)] - $elapsed
  @{ phase = 'work'; right = (Format-Clock $elapsed); line = "Just a guess from past chats: $(Format-Amount $left) more"; value = $elapsed / ($elapsed + $left) }
}
if ($env:TIME_LEFT_T3_TEST) { $mutex.Dispose(); return }

# ---- T3's own command-line tool, always in the background ----
$script:Jobs = New-Object Collections.ArrayList
function Start-Cli($cli, $argLine, $stdin, $then, $about) {
  if (-not $cli -or -not (Test-Path -LiteralPath $cli)) { & $then $null 1 $about; return }
  $info = New-Object Diagnostics.ProcessStartInfo
  if ($cli -match '\.(cmd|bat)$') { $info.FileName = $env:ComSpec; $info.Arguments = "/d /s /c `"`"$cli`" $argLine`"" } else { $info.FileName = $cli; $info.Arguments = $argLine }
  $info.UseShellExecute = $false; $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true; $info.RedirectStandardInput = $true
  $info.StandardOutputEncoding = [Text.Encoding]::UTF8
  try {
    $p = [Diagnostics.Process]::Start($info)
    if ($stdin) { $bytes = [Text.Encoding]::UTF8.GetBytes($stdin); $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length) }
    $p.StandardInput.Close()
    $null = $script:Jobs.Add(@{ p = $p; out = $p.StandardOutput.ReadToEndAsync(); err = $p.StandardError.ReadToEndAsync(); then = $then; about = $about; since = Get-Now })
  } catch { & $then $null 1 $about }
}
function Complete-Jobs {
  foreach ($job in @($script:Jobs)) {
    if ($job.p.HasExited -and $job.out.IsCompleted) {
      $script:Jobs.Remove($job)
      & $job.then $job.out.Result $job.p.ExitCode $job.about
      $job.p.Dispose()
    } elseif ((Get-Now) - $job.since -gt 30000) {
      $script:Jobs.Remove($job)
      try { $job.p.Kill() } catch {}
      & $job.then $null 1 $job.about
    }
  }
}

# ---- the window ----
[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Title="time-left" Width="340" SizeToContent="Height" WindowStyle="None" AllowsTransparency="True" Background="Transparent"
  Topmost="True" ShowInTaskbar="False" ShowActivated="False" ResizeMode="NoResize" FontFamily="Segoe UI" FontSize="12.5" UseLayoutRounding="True">
  <Window.Resources>
    <Style TargetType="Button">
      <Setter Property="Foreground" Value="#E8E6E1"/><Setter Property="Background" Value="#2C2C31"/><Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Margin" Value="0,0,6,6"/><Setter Property="Padding" Value="9,4"/><Setter Property="Focusable" Value="False"/>
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Button">
        <Border x:Name="b" Background="{TemplateBinding Background}" CornerRadius="6" Padding="{TemplateBinding Padding}"><ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
        <ControlTemplate.Triggers>
          <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Background" Value="#43434A"/></Trigger>
          <Trigger Property="IsPressed" Value="True"><Setter TargetName="b" Property="Background" Value="#57575F"/></Trigger>
          <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.45"/></Trigger>
        </ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
    </Style>
  </Window.Resources>
  <Border CornerRadius="10" Background="#F51B1B1F" BorderBrush="#3A3A40" BorderThickness="1">
    <StackPanel>
      <Border x:Name="Head" Background="Transparent" Cursor="SizeAll" ToolTip="Drag to move. Right-click for more.">
        <StackPanel>
          <Border Height="5" CornerRadius="9,9,0,0"><Border.Background>
            <LinearGradientBrush MappingMode="Absolute" StartPoint="0,0" EndPoint="9,9" SpreadMethod="Repeat">
              <GradientStop Color="#F5B81F" Offset="0"/><GradientStop Color="#F5B81F" Offset="0.5"/><GradientStop Color="#1B1B1F" Offset="0.5"/><GradientStop Color="#1B1B1F" Offset="1"/>
            </LinearGradientBrush></Border.Background></Border>
          <DockPanel Margin="12,7,8,4">
            <Button x:Name="Fold" DockPanel.Dock="Right" Margin="6,0,0,0" Padding="7,0,7,2" Background="Transparent" Content="&#x2013;" ToolTip="Make it small or big"/>
            <TextBlock x:Name="Limit" DockPanel.Dock="Right" Foreground="#A9A7A1" VerticalAlignment="Center" FontSize="11.5"/>
            <TextBlock x:Name="Name" Text="time-left" Foreground="#F5B81F" FontWeight="SemiBold" VerticalAlignment="Center" TextTrimming="CharacterEllipsis"/>
          </DockPanel>
        </StackPanel>
      </Border>
      <StackPanel x:Name="Rows" Margin="12,0,12,6"/>
    </StackPanel>
  </Border>
</Window>
'@
$win = [Windows.Markup.XamlReader]::Load((New-Object Xml.XmlNodeReader $xaml))
$head = $win.FindName('Head'); $rows = $win.FindName('Rows'); $limit = $win.FindName('Limit'); $name = $win.FindName('Name'); $fold = $win.FindName('Fold')
$Color = @{ work = New-Brush '#F5B81F'; wait = New-Brush '#FF7A59'; done = New-Brush '#6CCB7F'; bad = New-Brush '#9A98A0'; text = New-Brush '#F2F0EB'; soft = New-Brush '#A9A7A1'; track = New-Brush '#34343A' }

$script:Cards = @{}; $script:Files = @{}; $script:Info = @{}; $script:Sent = @{}; $script:Hidden = @{}
$script:Shape = ''; $script:Open = $null; $script:Cli = $null; $script:LimitAt = 0; $script:LimitText = ''; $script:SeenT3 = Get-Now; $script:IsFolded = $false
$Place = Join-Path $Root 'place.json'; $Mine = Join-Path $Root 'my-buttons.txt'; $Alive = Join-Path $Root 'bar.alive'

function Save-Place { @{ left = $win.Left; top = $win.Top; folded = $script:IsFolded } | ConvertTo-Json | Set-Content -Encoding utf8 $Place }
$area = [Windows.SystemParameters]::WorkArea
$win.Left = $area.Right - 364; $win.Top = $area.Top + 96
$saved = Read-JsonFile $Place
if ($saved) {
  $script:IsFolded = [bool]$saved.folded
  $vl = [Windows.SystemParameters]::VirtualScreenLeft; $vt = [Windows.SystemParameters]::VirtualScreenTop
  # Ignored when that screen is no longer there.
  if ($saved.left -ge $vl -and $saved.left -le $vl + [Windows.SystemParameters]::VirtualScreenWidth - 120 -and $saved.top -ge $vt -and $saved.top -le $vt + [Windows.SystemParameters]::VirtualScreenHeight - 60) { $win.Left = $saved.left; $win.Top = $saved.top }
}

function Get-MyButtons {
  if (-not (Test-Path $Mine)) { return @() }
  @([IO.File]::ReadAllLines($Mine) | Where-Object { $_ -notmatch '^\s*#' -and $_ -match '^\s*([^:]{1,30}?)\s*:\s*(\S.*)$' } | Select-Object -First 6 | ForEach-Object { $null = $_ -match '^\s*([^:]{1,30}?)\s*:\s*(\S.*)$'; [pscustomobject]@{ label = $Matches[1]; text = $Matches[2].Trim() } })
}

function Read-Chats {
  $now = Get-Now
  $found = @{}
  foreach ($file in [IO.Directory]::GetFiles($Chats, '*.json')) {
    $at = [IO.File]::GetLastWriteTimeUtc($file)
    if (([DateTime]::UtcNow - $at).TotalHours -gt 24) { Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue; continue }
    $old = $script:Files[$file]
    if (-not $old -or $old.at -ne $at) { $chat = Read-JsonFile $file; if ($chat) { $old = @{ at = $at; chat = $chat } } }
    if ($old) { $found[$file] = $old }
  }
  $script:Files = $found
  $list = foreach ($entry in $found.Values) {
    $chat = $entry.chat
    $script:Cli = if ($chat.cli) { $chat.cli } else { $script:Cli }
    $info = $script:Info[$chat.thread]
    # A chat stopped by hand sends no event, so T3 itself is asked.
    $chat | Add-Member -Force stoppedAt $(if ($info -and $info.stoppedAt -and $info.stoppedAt -gt $chat.startedAt -and $info.fileAt -eq $entry.at) { $info.stoppedAt } else { $null })
    $chat | Add-Member -Force fileAt $entry.at
    $end = if ($chat.doneAt) { $chat.doneAt } else { $chat.stoppedAt }
    if ($end -and $now - $end -gt 1800000) { continue }
    if ($script:Hidden[$chat.thread] -eq $chat.startedAt) { continue }
    $chat
  }
  # Working chats first, then the newest.
  @($list | Sort-Object @{ e = { [bool]($_.doneAt -or $_.stoppedAt) } }, @{ e = { $_.startedAt }; Descending = $true } | Select-Object -First 4)
}

function Update-Thread($chat) {
  $script:Info[$chat.thread] = @{ title = $script:Info[$chat.thread].title; askedAt = Get-Now; stoppedAt = $script:Info[$chat.thread].stoppedAt; fileAt = $script:Info[$chat.thread].fileAt }
  Start-Cli $chat.cli "thread show $($chat.thread) --json" $null {
    param($out, $code, $about)
    if ($code -ne 0 -or -not $out) { return }
    try { $thread = ($out | ConvertFrom-Json).thread } catch { return }
    $info = $script:Info[$about.thread]; $info.title = $thread.title
    if ($about.ended) { return }
    $info.stoppedAt = if ($thread.activeRunId -or $thread.pendingRequestCount) { $null } else { Get-Now }
    $info.fileAt = $about.fileAt
  } @{ thread = $chat.thread; fileAt = $chat.fileAt; ended = [bool]$chat.doneAt }
}

function Update-Limit {
  $script:LimitAt = Get-Now
  Start-Cli $script:Cli 'usage limits' $null {
    param($out, $code)
    if ($code -ne 0 -or -not $out) { return }
    try { $five = ($out | ConvertFrom-Json).accounts | Where-Object { $_.driver -eq 'claudeAgent' } | ForEach-Object { $_.limits.windows } | Where-Object { $_.id -eq 'five_hour' } | Select-Object -First 1 } catch { return }
    if ($five) { $script:LimitText = '{0}% of limit left, resets {1}' -f [Math]::Round($five.remainingPercent), ([DateTimeOffset]::Parse($five.resetsAt).ToLocalTime().ToString('h:mm tt')) }
  } $null
}

$onSend = {
  $b = $this; $it = $b.Tag
  if ($script:Sent[$it.thread] -and $script:Sent[$it.thread].state -eq 'sending') { return }
  $script:Sent[$it.thread] = @{ state = 'sending'; text = "Sending `"$($it.label)`"..."; at = Get-Now }
  Start-Cli $it.cli "thread send $($it.thread) -" $it.text {
    param($out, $code, $about)
    $text = if ($code -eq 0) { "Sent `"$($about.label)`"$(if ($about.busy) { '. It goes next, after this.' })" } else { "Couldn't send `"$($about.label)`". Is T3 Code open?" }
    $script:Sent[$about.thread] = @{ state = 'sent'; text = $text; at = Get-Now }
  } $it
  Update-Bar
}
$onRow = { $script:Open = $this.Tag; Update-Bar }
$onClose = { $script:Hidden[$this.Tag.thread] = $this.Tag.startedAt; Update-Bar }

function New-Card($chat, $isOpen) {
  $card = @{}
  $panel = New-Object Windows.Controls.StackPanel; $panel.Margin = '0,5,0,5'; $panel.Background = [Windows.Media.Brushes]::Transparent
  $panel.Tag = $chat.thread; $panel.Add_MouseLeftButtonUp($onRow)
  $top = New-Object Windows.Controls.DockPanel
  if ($chat.doneAt -or $chat.stoppedAt) {
    $x = New-Object Windows.Controls.Button; $x.Content = [string][char]0x00D7; $x.Tag = $chat; $x.ToolTip = 'Take this off the bar'; $x.Background = [Windows.Media.Brushes]::Transparent
    $x.Margin = '4,0,-4,0'; $x.Padding = '5,0'; $x.Add_Click($onClose); [Windows.Controls.DockPanel]::SetDock($x, 'Right'); $null = $top.Children.Add($x)
  }
  $card.right = New-Object Windows.Controls.TextBlock; $card.right.FontWeight = 'SemiBold'; $card.right.Margin = '8,0,0,0'; [Windows.Controls.DockPanel]::SetDock($card.right, 'Right')
  $card.title = New-Object Windows.Controls.TextBlock; $card.title.TextTrimming = 'CharacterEllipsis'; $card.title.Foreground = $Color.text; $card.title.FontWeight = 'SemiBold'
  $null = $top.Children.Add($card.right); $null = $top.Children.Add($card.title)
  $track = New-Object Windows.Controls.Border; $track.Height = 4; $track.CornerRadius = 2; $track.Background = $Color.track; $track.Margin = '0,6,0,5'
  $card.fill = New-Object Windows.Controls.Border; $card.fill.CornerRadius = 2; $card.fill.HorizontalAlignment = 'Left'; $track.Child = $card.fill
  $card.line = New-Object Windows.Controls.TextBlock; $card.line.Foreground = $Color.soft; $card.line.TextWrapping = 'Wrap'
  $null = $panel.Children.Add($top); $null = $panel.Children.Add($track); $null = $panel.Children.Add($card.line)
  if ($isOpen) {
    # A waiting chat would take the message as its answer, so there are no buttons then.
    if (-not $chat.waitingSince) {
      $wrap = New-Object Windows.Controls.WrapPanel; $wrap.Margin = '0,8,0,-2'
      foreach ($b in @($chat.buttons) + @(Get-MyButtons)) {
        if (-not $b) { continue }
        $button = New-Object Windows.Controls.Button; $button.Content = New-Object Windows.Controls.TextBlock -Property @{ Text = $b.label }; $button.ToolTip = $b.text
        $button.Tag = @{ thread = $chat.thread; cli = $chat.cli; text = $b.text; label = $b.label; busy = -not ($chat.doneAt -or $chat.stoppedAt) }
        $button.Add_Click($onSend); $null = $wrap.Children.Add($button)
      }
      $null = $panel.Children.Add($wrap)
    }
    $card.note = New-Object Windows.Controls.TextBlock; $card.note.Foreground = $Color.work; $card.note.TextWrapping = 'Wrap'; $card.note.Visibility = 'Collapsed'
    $null = $panel.Children.Add($card.note)
  }
  $card.panel = $panel
  $card
}

function Update-Bar {
  $now = Get-Now
  $list = @(Read-Chats)
  $turns = @(Read-JsonFile (Join-Path $Root 'turns.json') | ForEach-Object { $_ }); if ($turns.Count -lt 20) { $turns = @($turns) + $TypicalTurns }
  if ($list.Count -and -not ($list | Where-Object { $_.thread -eq $script:Open })) { $script:Open = $list[0].thread }
  $mineAt = if (Test-Path $Mine) { [IO.File]::GetLastWriteTimeUtc($Mine).Ticks } else { 0 }
  # Rebuilt only when something other than the numbers changed, so a click is never lost.
  $shape = "$mineAt|$($script:Open)|$($script:IsFolded)|" + (($list | ForEach-Object { "$($_.thread),$($_.startedAt),$($_.doneAt),$($_.stoppedAt),$([bool]$_.waitingSince),$(($_.buttons | ForEach-Object { $_.label }) -join '/')" }) -join ';')
  if ($shape -ne $script:Shape) {
    $script:Shape = $shape; $rows.Children.Clear(); $script:Cards = @{}
    if (-not $script:IsFolded) { foreach ($chat in $list) { $card = New-Card $chat ($chat.thread -eq $script:Open); $script:Cards[$chat.thread] = $card; $null = $rows.Children.Add($card.panel) } }
    $rows.Visibility = if ($script:IsFolded -or -not $list.Count) { 'Collapsed' } else { 'Visible' }
    $fold.Content = if ($script:IsFolded) { '+' } else { [string][char]0x2013 }
  }
  foreach ($chat in $list) {
    $card = $script:Cards[$chat.thread]; if (-not $card) { continue }
    $view = Get-View $chat $now $turns
    $title = $script:Info[$chat.thread].title
    $card.title.Text = if ($title) { $title } elseif ($chat.folder) { $chat.folder } else { 'Chat' }
    $card.right.Text = $view.right; $card.right.Foreground = $Color[$view.phase]; $card.fill.Background = $Color[$view.phase]
    $card.fill.Width = 314 * [Math]::Min(1.0, [Math]::Max(0.02, [double]$view.value)); $card.line.Text = $view.line
    if ($card.note) {
      $note = $script:Sent[$chat.thread]
      if ($note -and ($note.state -eq 'sending' -or $now - $note.at -lt 8000)) { $card.note.Text = $note.text; $card.note.Visibility = 'Visible' } else { $card.note.Visibility = 'Collapsed' }
    }
  }
  if ($script:IsFolded -and $list.Count) {
    $view = Get-View $list[0] $now $turns
    $waits = @($list | Where-Object { $_.waitingSince -and -not $_.doneAt -and -not $_.stoppedAt })
    $name.Text = if ($waits.Count) { 'a chat needs you' } else { $view.right }; $limit.Text = ''
  } else { $name.Text = 'time-left'; $limit.Text = $script:LimitText }
  $script:Count = $list.Count
  # One question to T3 at a time.
  if (-not $script:Jobs.Count) {
    $ask = $list | Where-Object { $i = $script:Info[$_.thread]; -not $i -or ($now - $i.askedAt -gt 20000 -and -not $_.doneAt -and -not $_.stoppedAt -and $now - ([DateTimeOffset]$_.fileAt).ToUnixTimeMilliseconds() -gt 15000) } | Select-Object -First 1
    if ($ask) { Update-Thread $ask } elseif ($script:Cli -and $list.Count -and $now - $script:LimitAt -gt 120000) { Update-Limit }
  }
}

# ---- moving, menu ----
$head.Add_MouseLeftButtonDown({ try { $win.DragMove(); Save-Place } catch {} })
$fold.Add_Click({ $script:IsFolded = -not $script:IsFolded; Save-Place; Update-Bar })
$menu = New-Object Windows.Controls.ContextMenu
function Add-Item($text, $do) { $i = New-Object Windows.Controls.MenuItem; $i.Header = $text; $i.Add_Click($do); $null = $menu.Items.Add($i) }
Add-Item 'My own buttons...' {
  if (-not (Test-Path $Mine)) { "# One button per line, as  Label: message. Up to 6. Save the file and they show up.`r`n# Example (take away the # to use it):`r`n# Ship it: Commit this and push it." | Set-Content -Encoding utf8 $Mine }
  Start-Process notepad.exe "`"$Mine`""
}
Add-Item 'Hide until my next message' { $win.Close() }
Add-Item 'Turn off (start-bar.cmd turns it back on)' { $null = New-Item -ItemType File -Force (Join-Path $Root 'off'); $win.Close() }
$head.ContextMenu = $menu

$win.Add_SourceInitialized({
  # Clicking the bar never takes the keyboard away from T3 Code.
  $h = (New-Object Windows.Interop.WindowInteropHelper $win).Handle
  $null = [TL.Win]::SetWindowLong($h, -20, ([TL.Win]::GetWindowLong($h, -20) -bor 0x08000000 -bor 0x80))
})

$script:Front = @{}; $script:Tick = 0; $script:Count = 0
function Test-T3InFront {
  [uint32]$id = 0; $null = [TL.Win]::GetWindowThreadProcessId([TL.Win]::GetForegroundWindow(), [ref]$id)
  if ($id -eq $PID) { return $true }
  if (-not $script:Front.ContainsKey($id)) { if ($script:Front.Count -gt 200) { $script:Front = @{} }; $script:Front[$id] = try { [Diagnostics.Process]::GetProcessById($id).ProcessName -like 'T3 Code*' } catch { $false } }
  $script:Front[$id]
}
$timer = New-Object Windows.Threading.DispatcherTimer; $timer.Interval = [TimeSpan]::FromMilliseconds(500)
$timer.Add_Tick({
  try {
    $script:Tick++
    Complete-Jobs
    $isFront = $AlwaysShow -or (Test-T3InFront)
    if ($isFront) { $script:SeenT3 = Get-Now }
    if ($script:Tick % 10 -eq 1) {
      [IO.File]::WriteAllText($Alive, "$PID")
      # T3 Code has been closed: nothing left to show.
      if (-not $isFront -and (Get-Now) - $script:SeenT3 -gt 60000 -and -not (Get-Process 'T3 Code*' -ErrorAction SilentlyContinue)) { $win.Close(); return }
    }
    if (($isFront -or $script:Tick -lt 4) -and $script:Tick % 2 -eq 1) { Update-Bar }
    $want = if ($isFront -and $script:Count) { 'Visible' } else { 'Hidden' }
    if ($win.Visibility -ne $want -and -not $menu.IsOpen) { $win.Visibility = $want }
  } catch { "$(Get-Date -Format s) $($_.Exception.Message) line $($_.InvocationInfo.ScriptLineNumber)" | Set-Content -Encoding utf8 (Join-Path $Root 'last-error.txt') }
})
$win.Add_Closed({ $timer.Stop(); Remove-Item -LiteralPath $Alive -ErrorAction SilentlyContinue; [Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown() })
$timer.Start()
[Windows.Threading.Dispatcher]::Run()
$mutex.Dispose()
