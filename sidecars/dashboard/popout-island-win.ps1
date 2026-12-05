param(
  [string]$DockPosition = "top-center"
)

$ErrorActionPreference = "Stop"

# Read configuration strictly from process environment (never CLI args, preventing token leaks in process listings)
$apiBase = if ($env:AGY_DART_ISLAND_API_BASE) { $env:AGY_DART_ISLAND_API_BASE.Trim().TrimEnd('/') } else { "" }
$apiToken = if ($env:AGY_DART_ISLAND_TOKEN) { $env:AGY_DART_ISLAND_TOKEN.Trim() } else { "" }
$initTheme = if ($env:AGY_DART_ISLAND_THEME) { $env:AGY_DART_ISLAND_THEME.Trim().ToLowerInvariant() } else { "light" }
$initPalette = if ($env:AGY_DART_ISLAND_PALETTE) { $env:AGY_DART_ISLAND_PALETTE.Trim().ToLowerInvariant() } else { "macaron" }
$initLang = if ($env:AGY_DART_ISLAND_LANG) { $env:AGY_DART_ISLAND_LANG.Trim().ToLowerInvariant() } else { "zh" }
$initPin = if ($env:AGY_DART_ISLAND_PIN -eq "0") { $false } else { $true }
$initConvId = if ($env:AGY_DART_ISLAND_CONV_ID) { $env:AGY_DART_ISLAND_CONV_ID.Trim() } else { "" }
$isDemoMode = ($env:AGY_DART_ISLAND_DEMO -eq "1")

# Strict loopback-only guard
function Test-SafeLoopbackBase([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return $false }
  try {
    $u = [System.Uri]$raw
    if ($u.Scheme -ne "http") { return $false }
    if (-not ($u.Host -eq "127.0.0.1" -or $u.Host -eq "localhost" -or $u.Host -eq "::1" -or $u.Host -eq "[::1]")) { return $false }
    if ($u.Port -le 0 -or $u.Port -gt 65535) { return $false }
    return $true
  } catch {
    return $false
  }
}

if (-not $isDemoMode -and -not (Test-SafeLoopbackBase $apiBase)) {
  exit 2
}

if ($initTheme -ne "mocha") { $initTheme = "light" }
if ($initPalette -ne "sakura" -and $initPalette -ne "classic") { $initPalette = "macaron" }
if ($initLang -ne "en") { $initLang = "zh" }

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Windows.Forms

# Ensure only one Dynamic Island instance runs per API base (prevents accidental duplicate overlays)
$mutexCreated = $false
$mutexKey = if ($isDemoMode) { "Local\AgyDartCompanionIslandDemo" } else { "Local\AgyDartCompanionIsland" }
$singleMutex = New-Object System.Threading.Mutex($true, $mutexKey, [ref]$mutexCreated)
if (-not $mutexCreated) {
  try { $singleMutex.Dispose() } catch {}
  exit 0
}

$xamlString = @'
<Window
  xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
  xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Title="agy-dart Companion"
  Width="410"
  Height="256"
  WindowStyle="None"
  AllowsTransparency="True"
  Background="Transparent"
  Topmost="True"
  ShowInTaskbar="False"
  ResizeMode="NoResize"
  UseLayoutRounding="True"
  SnapsToDevicePixels="True"
  TextOptions.TextFormattingMode="Ideal"
  TextOptions.TextRenderingMode="ClearType"
  FontFamily="Source Han Sans CN">

  <Window.Resources>
    <Style x:Key="FlatMicroBtn" TargetType="Button">
      <Setter Property="FontFamily" Value="Source Han Sans CN"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border
              x:Name="Bd"
              Background="{TemplateBinding Background}"
              BorderBrush="{TemplateBinding BorderBrush}"
              BorderThickness="{TemplateBinding BorderThickness}"
              CornerRadius="10"
              Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.88"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.72"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="FlatIconBtn" TargetType="Button">
      <Setter Property="Width" Value="22"/>
      <Setter Property="Height" Value="22"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border
              x:Name="Bd"
              Background="{TemplateBinding Background}"
              BorderBrush="{TemplateBinding BorderBrush}"
              BorderThickness="{TemplateBinding BorderThickness}"
              CornerRadius="11">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.85"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.68"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="ActionBtn" TargetType="Button">
      <Setter Property="FontFamily" Value="Source Han Sans CN"/>
      <Setter Property="Height" Value="28"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border
              x:Name="Bd"
              Background="{TemplateBinding Background}"
              BorderBrush="{TemplateBinding BorderBrush}"
              BorderThickness="{TemplateBinding BorderThickness}"
              CornerRadius="12"
              Padding="8,0">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.90"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.76"/>
              </Trigger>
              <Trigger Property="IsEnabled" Value="False">
                <Setter TargetName="Bd" Property="Opacity" Value="0.52"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="TinySpinBtn" TargetType="Button">
      <Setter Property="FontFamily" Value="Source Han Sans CN"/>
      <Setter Property="Width" Value="15"/>
      <Setter Property="Height" Value="18"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Bd" Background="{TemplateBinding Background}" CornerRadius="7">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Bd" Property="Background" Value="#24808080"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>

  <!-- Outer grid has null Background so transparent perimeter passes mouse clicks through -->
  <Grid>
    <Border
      x:Name="IslandShell"
      HorizontalAlignment="Center"
      VerticalAlignment="Top"
      Margin="0,12,0,0"
      Width="276"
      Height="36"
      CornerRadius="18"
      BorderThickness="1.5"
      Cursor="SizeAll">
      <Border.Effect>
        <DropShadowEffect x:Name="IslandShadow" BlurRadius="20" ShadowDepth="5" Direction="270" Opacity="0.22" Color="#000000"/>
      </Border.Effect>

      <Grid x:Name="IslandInnerGrid">
        <!-- ================= PILL (COLLAPSED DYNAMIC ISLAND) ================= -->
        <Grid x:Name="PillView" Margin="12,0,12,0" VerticalAlignment="Center" Visibility="Visible" Opacity="1">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>

          <Ellipse x:Name="PillStatusDot" Grid.Column="0" Width="7.5" Height="7.5" VerticalAlignment="Center" Margin="0,0,6,0"/>

          <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center">
            <TextBlock
              x:Name="PillTokensText"
              Text="--"
              FontSize="12.5"
              FontWeight="Bold"
              Typography.NumeralAlignment="Tabular"
              VerticalAlignment="Center"/>
            <TextBlock
              x:Name="PillPctText"
              Text="0%"
              FontSize="10.5"
              FontWeight="Medium"
              Typography.NumeralAlignment="Tabular"
              Margin="4,0,0,0"
              VerticalAlignment="Center"/>
          </StackPanel>

          <!-- Mini horizontal thermometer inside collapsed pill -->
          <Grid Grid.Column="2" Height="11" Margin="8,0,8,0" VerticalAlignment="Center">
            <Border
              x:Name="PillTrack"
              Height="6"
              Margin="7,0,0,0"
              VerticalAlignment="Center"
              CornerRadius="0,3,3,0"
              BorderThickness="0,1,1,1"/>
            <Ellipse
              x:Name="PillThermBulbOuter"
              Width="10.5"
              Height="10.5"
              HorizontalAlignment="Left"
              VerticalAlignment="Center"
              StrokeThickness="1"/>
            <Border
              x:Name="PillTrackInner"
              Height="4"
              Margin="8,0,1,0"
              VerticalAlignment="Center"
              CornerRadius="0,2,2,0"
              ClipToBounds="True">
              <Border x:Name="PillFill" HorizontalAlignment="Left" Width="4" Height="4" CornerRadius="0,2,2,0"/>
            </Border>
            <Rectangle x:Name="PillThermNeck" Width="5" Height="4" HorizontalAlignment="Left" VerticalAlignment="Center" Margin="6,0,0,0"/>
            <Ellipse x:Name="PillThermBulbFill" Width="8.5" Height="8.5" HorizontalAlignment="Left" VerticalAlignment="Center" Margin="1,0,0,0"/>
            <Ellipse Width="2.5" Height="2.5" Fill="#AAFFFFFF" HorizontalAlignment="Left" VerticalAlignment="Top" Margin="2.5,2.2,0,0" IsHitTestVisible="False"/>
            <Grid Margin="8,0,1,0" Height="6" VerticalAlignment="Center" IsHitTestVisible="False">
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="*"/>
              </Grid.ColumnDefinitions>
              <Border x:Name="PillTick1" Grid.Column="0" Width="1" Height="2.5" HorizontalAlignment="Right" VerticalAlignment="Top"/>
              <Border x:Name="PillTick2" Grid.Column="1" Width="1" Height="3.5" HorizontalAlignment="Right" VerticalAlignment="Top"/>
              <Border x:Name="PillTick3" Grid.Column="2" Width="1" Height="3.5" HorizontalAlignment="Right" VerticalAlignment="Top"/>
            </Grid>
          </Grid>

          <Border x:Name="PillDivider" Grid.Column="3" Width="1" Height="11" Margin="0,0,8,0" VerticalAlignment="Center"/>

          <StackPanel Grid.Column="4" Orientation="Horizontal" VerticalAlignment="Center">
            <TextBlock
              x:Name="PillTtlPrefix"
              Text="TTL"
              FontSize="9.5"
              FontWeight="Medium"
              Margin="0,1,4,0"
              VerticalAlignment="Center"/>
            <TextBlock
              x:Name="PillTtlText"
              Text="--:--"
              FontSize="11.5"
              FontWeight="Bold"
              Typography.NumeralAlignment="Tabular"
              VerticalAlignment="Center"/>
          </StackPanel>

          <Viewbox Grid.Column="5" Width="11" Height="11" Margin="6,0,0,0" VerticalAlignment="Center">
            <Canvas Width="24" Height="24">
              <Path x:Name="PillKeepaliveIcon" Data="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>
            </Canvas>
          </Viewbox>
        </Grid>

        <!-- ================= EXPANDED FRAMELESS ROUNDED CARD ================= -->
        <Grid x:Name="ExpandedView" Margin="12,10,12,12" Visibility="Collapsed" Opacity="0">
          <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
          </Grid.RowDefinitions>

          <!-- Row 0: Custom frameless top micro control strip -->
          <Grid Grid.Row="0" Margin="0,0,0,8">
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width="*"/>
              <ColumnDefinition Width="Auto"/>
            </Grid.ColumnDefinitions>

            <StackPanel Grid.Column="0" Orientation="Horizontal" VerticalAlignment="Center">
              <Button
                x:Name="AutoFollowBtn"
                Style="{StaticResource FlatMicroBtn}"
                Padding="7,2"
                BorderThickness="1.2"
                FontSize="10.5"
                FontWeight="Bold"
                Content="自动跟随"
                Margin="0,0,5,0"/>

              <Border x:Name="KeepaliveGroup" CornerRadius="10" BorderThickness="1.2" VerticalAlignment="Center">
                <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                  <Button
                    x:Name="KeepaliveToggleBtn"
                    Style="{StaticResource FlatMicroBtn}"
                    BorderThickness="0"
                    Background="Transparent"
                    Padding="7,2,5,2"
                    FontSize="10.5"
                    FontWeight="Bold"
                    Content="保活: 关"/>
                  <Border x:Name="KeepaliveSep" Width="1" Height="12" VerticalAlignment="Center"/>
                  <Button x:Name="KeepaliveMinusBtn" Style="{StaticResource TinySpinBtn}" Content="-" FontSize="11" FontWeight="Bold"/>
                  <TextBlock
                    x:Name="KeepaliveMaxText"
                    Text="×1"
                    FontSize="10.5"
                    FontWeight="Bold"
                    Typography.NumeralAlignment="Tabular"
                    VerticalAlignment="Center"
                    Margin="1,0,1,0"/>
                  <Button x:Name="KeepalivePlusBtn" Style="{StaticResource TinySpinBtn}" Content="+" FontSize="10.5" FontWeight="Bold"/>
                </StackPanel>
              </Border>
            </StackPanel>

            <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center">
              <Button x:Name="LockExpandBtn" Style="{StaticResource FlatIconBtn}" BorderThickness="1.2" Margin="0,0,3,0">
                <Viewbox Width="11" Height="11">
                  <Canvas Width="24" Height="24">
                    <Path x:Name="LockExpandIcon" Data="M12 17v5m-5-5h10l-1.5-4.5V6a1 1 0 00-1-1h-5a1 1 0 00-1 1v6.5L7 17z" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round"/>
                  </Canvas>
                </Viewbox>
              </Button>

              <Button x:Name="ThemeBtn" Style="{StaticResource FlatIconBtn}" BorderThickness="1.2" Margin="0,0,3,0">
                <Viewbox Width="11" Height="11">
                  <Canvas Width="24" Height="24">
                    <Path x:Name="ThemeIconRing" Data="M12 3a9 9 0 100 18 9 9 0 000-18z" StrokeThickness="2.2"/>
                    <Path x:Name="ThemeIconHalf" Data="M12 3a9 9 0 010 18z"/>
                  </Canvas>
                </Viewbox>
              </Button>

              <Button x:Name="RefreshBtn" Style="{StaticResource FlatIconBtn}" BorderThickness="1.2" Margin="0,0,3,0">
                <Viewbox Width="11" Height="11">
                  <Canvas Width="24" Height="24">
                    <Path x:Name="RefreshIcon" Data="M4 4v5h5M20 20v-5h-5M20 9A8 8 0 005.6 5.6L4 9m16 6l-1.6 3.4A8 8 0 014 15" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round"/>
                  </Canvas>
                </Viewbox>
              </Button>

              <Button x:Name="CloseBtn" Style="{StaticResource FlatIconBtn}" BorderThickness="1.2">
                <Viewbox Width="10" Height="10">
                  <Canvas Width="24" Height="24">
                    <Path x:Name="CloseIcon" Data="M6 6l12 12M18 6L6 18" StrokeThickness="2.5" StrokeStartLineCap="Round"/>
                  </Canvas>
                </Viewbox>
              </Button>
            </StackPanel>
          </Grid>

          <!-- Row 1: Context Spotlight Box with Horizontal Thermometer Gauge -->
          <Border x:Name="HeroBox" Grid.Row="1" CornerRadius="14" BorderThickness="1.3" Padding="10,7,10,8" Margin="0,0,0,8">
            <StackPanel>
              <Grid>
                <Grid.ColumnDefinitions>
                  <ColumnDefinition Width="*"/>
                  <ColumnDefinition Width="Auto"/>
                </Grid.ColumnDefinitions>

                <StackPanel Grid.Column="0" Orientation="Horizontal" VerticalAlignment="Center">
                  <TextBlock x:Name="HeroLabel" Text="CONTEXT" FontSize="10" FontWeight="Bold" VerticalAlignment="Center" Margin="0,1,6,0"/>
                  <TextBlock x:Name="HeroTokens" Text="0 tok" FontSize="15.5" FontWeight="Bold" Typography.NumeralAlignment="Tabular" VerticalAlignment="Center"/>
                </StackPanel>

                <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center">
                  <Border x:Name="PctPill" CornerRadius="7" Padding="6,1" BorderThickness="1" Margin="0,0,4,0">
                    <TextBlock x:Name="HeroPct" Text="0%" FontSize="10.5" FontWeight="Bold" Typography.NumeralAlignment="Tabular"/>
                  </Border>
                  <Border x:Name="WatermarkPill" CornerRadius="7" Padding="6,1" BorderThickness="1">
                    <TextBlock x:Name="HeroWatermark" Text="OK" FontSize="10" FontWeight="Bold"/>
                  </Border>
                </StackPanel>
              </Grid>

              <!-- Horizontal Thermometer Gauge -->
              <Grid Height="17" Margin="0,6,0,0">
                <Border
                  x:Name="HeroTrack"
                  Height="10"
                  Margin="11,0,0,0"
                  VerticalAlignment="Center"
                  CornerRadius="0,5,5,0"
                  BorderThickness="0,1.3,1.3,1.3"/>
                <Ellipse
                  x:Name="ThermBulbOuter"
                  Width="16"
                  Height="16"
                  HorizontalAlignment="Left"
                  VerticalAlignment="Center"
                  StrokeThickness="1.3"/>
                <Border
                  x:Name="HeroTrackInner"
                  Height="7.4"
                  Margin="12,0,1.3,0"
                  VerticalAlignment="Center"
                  CornerRadius="0,3.7,3.7,0"
                  ClipToBounds="True">
                  <Border x:Name="HeroFill" HorizontalAlignment="Left" Width="8" Height="7.4" CornerRadius="0,3.7,3.7,0"/>
                </Border>
                <Rectangle
                  x:Name="ThermNeckBridge"
                  Width="7"
                  Height="7.4"
                  HorizontalAlignment="Left"
                  VerticalAlignment="Center"
                  Margin="9,0,0,0"/>
                <Ellipse
                  x:Name="ThermBulbFill"
                  Width="13.2"
                  Height="13.2"
                  HorizontalAlignment="Left"
                  VerticalAlignment="Center"
                  Margin="1.4,0,0,0"/>
                <Ellipse
                  Width="4"
                  Height="4"
                  Fill="#B8FFFFFF"
                  HorizontalAlignment="Left"
                  VerticalAlignment="Top"
                  Margin="4,3.2,0,0"
                  IsHitTestVisible="False"/>
                <Border
                  Height="1.6"
                  Margin="14,5.4,5,0"
                  VerticalAlignment="Top"
                  CornerRadius="0.8"
                  Background="#48FFFFFF"
                  IsHitTestVisible="False"/>
                <Grid Margin="12,0,2,0" Height="10" VerticalAlignment="Center" IsHitTestVisible="False">
                  <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="*"/>
                  </Grid.ColumnDefinitions>
                  <Border x:Name="Tick1" Grid.Column="0" Width="1" Height="3.2" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                  <Border x:Name="Tick2" Grid.Column="1" Width="1.2" Height="5" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                  <Border x:Name="Tick3" Grid.Column="2" Width="1" Height="3.2" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                  <Border x:Name="Tick4" Grid.Column="3" Width="1.2" Height="5.5" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                  <Border x:Name="Tick5" Grid.Column="4" Width="1" Height="3.2" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                  <Border x:Name="Tick6" Grid.Column="5" Width="1.4" Height="6" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                  <Border x:Name="Tick7" Grid.Column="6" Width="1.4" Height="5.5" HorizontalAlignment="Right" VerticalAlignment="Top"/>
                </Grid>
              </Grid>
            </StackPanel>
          </Border>

          <!-- Row 2: Prompt Cache TTL Row -->
          <StackPanel Grid.Row="2" Margin="2,0,2,9">
            <Grid>
              <Grid.ColumnDefinitions>
                <ColumnDefinition Width="Auto"/>
                <ColumnDefinition Width="*"/>
              </Grid.ColumnDefinitions>
              <TextBlock x:Name="TtlLabel" Grid.Column="0" Text="提示词缓存 TTL" FontSize="10.5" FontWeight="Bold" VerticalAlignment="Center"/>
              <TextBlock
                x:Name="TtlValueText"
                Grid.Column="1"
                Text="--"
                FontSize="10.5"
                FontWeight="Bold"
                Typography.NumeralAlignment="Tabular"
                HorizontalAlignment="Right"
                VerticalAlignment="Center"/>
            </Grid>
            <Border x:Name="TtlTrack" Height="5.5" CornerRadius="2.75" BorderThickness="1" Margin="0,4,0,0" ClipToBounds="True">
              <Border x:Name="TtlFill" HorizontalAlignment="Left" Width="4" Height="3.5" CornerRadius="2"/>
            </Border>
          </StackPanel>

          <!-- Row 3: Quick Handoff Action Buttons -->
          <Grid Grid.Row="3">
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width="*"/>
              <ColumnDefinition Width="7"/>
              <ColumnDefinition Width="*"/>
            </Grid.ColumnDefinitions>
            <Button x:Name="CopyPromptBtn" Grid.Column="0" Style="{StaticResource ActionBtn}" BorderThickness="1.3" FontSize="11" FontWeight="Bold" Content="复制交接提示词"/>
            <Button x:Name="CopyBriefBtn" Grid.Column="2" Style="{StaticResource ActionBtn}" BorderThickness="1.3" FontSize="11" FontWeight="Bold" Content="复制实时简报"/>
          </Grid>
        </Grid>
      </Grid>
    </Border>
  </Grid>
</Window>
'@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$xamlString)
$window = [Windows.Markup.XamlReader]::Load($reader)
$window.Topmost = $initPin

$el = @{}
@(
  "IslandShell", "IslandShadow", "IslandInnerGrid",
  "PillView", "PillStatusDot", "PillTokensText", "PillPctText", "PillTrack", "PillTrackInner", "PillFill",
  "PillThermBulbOuter", "PillThermBulbFill", "PillThermNeck", "PillTick1", "PillTick2", "PillTick3",
  "PillDivider", "PillTtlPrefix", "PillTtlText", "PillKeepaliveIcon",
  "ExpandedView", "AutoFollowBtn", "KeepaliveGroup", "KeepaliveToggleBtn", "KeepaliveSep", "KeepaliveMinusBtn", "KeepaliveMaxText", "KeepalivePlusBtn",
  "LockExpandBtn", "LockExpandIcon", "ThemeBtn", "ThemeIconRing", "ThemeIconHalf", "RefreshBtn", "RefreshIcon", "CloseBtn", "CloseIcon",
  "HeroBox", "HeroLabel", "HeroTokens", "PctPill", "HeroPct", "WatermarkPill", "HeroWatermark",
  "HeroTrack", "HeroTrackInner", "HeroFill", "ThermBulbOuter", "ThermBulbFill", "ThermNeckBridge",
  "Tick1", "Tick2", "Tick3", "Tick4", "Tick5", "Tick6", "Tick7",
  "TtlLabel", "TtlValueText", "TtlTrack", "TtlFill",
  "CopyPromptBtn", "CopyBriefBtn"
) | ForEach-Object { $el[$_] = $window.FindName($_) }

function New-Brush([string]$hex) {
  $b = (New-Object System.Windows.Media.BrushConverter).ConvertFromString($hex)
  $b.Freeze()
  return $b
}

function New-HGrad([string]$hex1, [string]$hex2) {
  $g = New-Object System.Windows.Media.LinearGradientBrush
  $g.StartPoint = New-Object System.Windows.Point(0, 0.5)
  $g.EndPoint = New-Object System.Windows.Point(1, 0.5)
  $c1 = [System.Windows.Media.ColorConverter]::ConvertFromString($hex1)
  $c2 = [System.Windows.Media.ColorConverter]::ConvertFromString($hex2)
  $g.GradientStops.Add((New-Object System.Windows.Media.GradientStop($c1, 0.0)))
  $g.GradientStops.Add((New-Object System.Windows.Media.GradientStop($c2, 1.0)))
  $g.Freeze()
  return $g
}

# 6 authentic agy-dart theme palettes: macaron | sakura (S19 zero-green pink-berry) | classic x light | mocha
$themes = [ordered]@{
  "macaron:light" = @{
    Palette = "macaron"; Theme = "light"
    ShellBg = "#FAF4F4F0"; ShellBorder = "#141414"; ShadowColor = "#141414"; ShadowOpacity = 0.20
    HeroBg = "#FFFFFF"; HeroBorderOk = "#141414"; HeroBorderWarn = "#C46A00"; HeroBorderCrit = "#B42318"
    TextPrimary = "#141414"; TextMuted = "#57595E"; Divider = "#C8C8C0"
    TrackBg = "#24262D"; TrackBorder = "#141414"
    TickNormal = "#66FFFFFF"; TickWarn = "#CCFFC900"; TickCrit = "#CCFF6B4A"
    FillOk1 = "#B1FF6B"; FillOk2 = "#98F5FF"
    FillWarn1 = "#FFC900"; FillWarn2 = "#FF8C1A"
    FillCrit1 = "#FF6B4A"; FillCrit2 = "#FF4D8D"
    OkColor = "#1E5600"; OkBg = "#EEFFDE"; OkBorder = "#246300"
    WarnColor = "#8A4600"; WarnBg = "#FFF1DC"; WarnBorder = "#C46A00"
    CritColor = "#B42318"; CritBg = "#FFEDE8"; CritBorder = "#B42318"
    AccentBg = "#FFC900"; AccentFg = "#141414"; AccentBorder = "#141414"
    ChipOnBg = "#B1FF6B"; ChipOnFg = "#141414"; ChipOnBorder = "#141414"
    ChipLockBg = "#FFC900"; ChipLockFg = "#141414"; ChipLockBorder = "#141414"
    KeepOnBg = "#D8FAFF"; KeepOnFg = "#055E73"; KeepOnBorder = "#141414"
    KeepOffBg = "#FFFFFF"; KeepOffFg = "#57595E"; KeepOffBorder = "#141414"
    IconBg = "#FFFFFF"; IconFg = "#141414"; IconBorder = "#141414"
    SecBtnBg = "#FFFFFF"; SecBtnFg = "#141414"; SecBtnBorder = "#141414"
    TtlOk = "#055E73"; TtlWarn = "#8A4600"; TtlCrit = "#B42318"
    TtlBarOk = "#98F5FF"; TtlBarWarn = "#FFC900"; TtlBarCrit = "#FF6B4A"
    BorderThick = 1.6
  }
  "macaron:mocha" = @{
    Palette = "macaron"; Theme = "mocha"
    ShellBg = "#F211141B"; ShellBorder = "#3A4258"; ShadowColor = "#000000"; ShadowOpacity = 0.44
    HeroBg = "#181C26"; HeroBorderOk = "#343B4E"; HeroBorderWarn = "#FFD25A"; HeroBorderCrit = "#FF6B4A"
    TextPrimary = "#F4F5F7"; TextMuted = "#9AA2B4"; Divider = "#2C3242"
    TrackBg = "#0A0C10"; TrackBorder = "#343B4E"
    TickNormal = "#55FFFFFF"; TickWarn = "#CCFFC900"; TickCrit = "#CCFF6B4A"
    FillOk1 = "#B1FF6B"; FillOk2 = "#98F5FF"
    FillWarn1 = "#FFC900"; FillWarn2 = "#FF9E2C"
    FillCrit1 = "#FF6B4A"; FillCrit2 = "#FF90E8"
    OkColor = "#B1FF6B"; OkBg = "#24B1FF6B"; OkBorder = "#66B1FF6B"
    WarnColor = "#FFD25A"; WarnBg = "#24FFD25A"; WarnBorder = "#66FFD25A"
    CritColor = "#FF6B4A"; CritBg = "#24FF6B4A"; CritBorder = "#66FF6B4A"
    AccentBg = "#FFC900"; AccentFg = "#141414"; AccentBorder = "#141414"
    ChipOnBg = "#26B1FF6B"; ChipOnFg = "#B1FF6B"; ChipOnBorder = "#B1FF6B"
    ChipLockBg = "#28FFC900"; ChipLockFg = "#FFC900"; ChipLockBorder = "#FFC900"
    KeepOnBg = "#2298F5FF"; KeepOnFg = "#98F5FF"; KeepOnBorder = "#6698F5FF"
    KeepOffBg = "#1C202B"; KeepOffFg = "#9AA2B4"; KeepOffBorder = "#343B4E"
    IconBg = "#1C202B"; IconFg = "#C6CDDC"; IconBorder = "#343B4E"
    SecBtnBg = "#1E222D"; SecBtnFg = "#F4F5F7"; SecBtnBorder = "#3B4256"
    TtlOk = "#98F5FF"; TtlWarn = "#FFD25A"; TtlCrit = "#FF6B4A"
    TtlBarOk = "#98F5FF"; TtlBarWarn = "#FFD25A"; TtlBarCrit = "#FF6B4A"
    BorderThick = 1.5
  }
  "sakura:light" = @{
    Palette = "sakura"; Theme = "light"
    ShellBg = "#FAFFF5F8"; ShellBorder = "#F4A5BA"; ShadowColor = "#8F2447"; ShadowOpacity = 0.16
    HeroBg = "#FFF9FB"; HeroBorderOk = "#FFC2D1"; HeroBorderWarn = "#D4846A"; HeroBorderCrit = "#B83254"
    TextPrimary = "#733146"; TextMuted = "#85455A"; Divider = "#FFC2D1"
    TrackBg = "#FFE5EC"; TrackBorder = "#F4A5BA"
    TickNormal = "#888F2447"; TickWarn = "#CCD4846A"; TickCrit = "#CCB83254"
    FillOk1 = "#FFB8CA"; FillOk2 = "#FF8FAB"
    FillWarn1 = "#F5B89E"; FillWarn2 = "#D4846A"
    FillCrit1 = "#E0527B"; FillCrit2 = "#B83254"
    OkColor = "#8C2B4B"; OkBg = "#FFEAF0"; OkBorder = "#F4A5BA"
    WarnColor = "#8A3E2D"; WarnBg = "#FFF0EB"; WarnBorder = "#E5A58E"
    CritColor = "#8E1B3A"; CritBg = "#FFE0E9"; CritBorder = "#B83254"
    AccentBg = "#FF8FAB"; AccentFg = "#4E182A"; AccentBorder = "#E87498"
    ChipOnBg = "#FFD6E2"; ChipOnFg = "#733146"; ChipOnBorder = "#F4A5BA"
    ChipLockBg = "#FFF0EB"; ChipLockFg = "#8A3E2D"; ChipLockBorder = "#D4846A"
    KeepOnBg = "#FFE5EC"; KeepOnFg = "#8F2447"; KeepOnBorder = "#F4A5BA"
    KeepOffBg = "#FFF9FB"; KeepOffFg = "#85455A"; KeepOffBorder = "#FFC2D1"
    IconBg = "#FFF9FB"; IconFg = "#733146"; IconBorder = "#FFC2D1"
    SecBtnBg = "#FFF9FB"; SecBtnFg = "#733146"; SecBtnBorder = "#F4A5BA"
    TtlOk = "#8C2B4B"; TtlWarn = "#8A3E2D"; TtlCrit = "#8E1B3A"
    TtlBarOk = "#FF8FAB"; TtlBarWarn = "#D4846A"; TtlBarCrit = "#B83254"
    BorderThick = 1.4
  }
  "sakura:mocha" = @{
    Palette = "sakura"; Theme = "mocha"
    ShellBg = "#F21A0E14"; ShellBorder = "#7C3F59"; ShadowColor = "#000000"; ShadowOpacity = 0.48
    HeroBg = "#25141C"; HeroBorderOk = "#5C2E42"; HeroBorderWarn = "#E89D84"; HeroBorderCrit = "#E0527B"
    TextPrimary = "#FCEAF0"; TextMuted = "#C48EA2"; Divider = "#5C2E42"
    TrackBg = "#140A0F"; TrackBorder = "#5C2E42"
    TickNormal = "#66FCEAF0"; TickWarn = "#CCF7BCA4"; TickCrit = "#CCE0527B"
    FillOk1 = "#FFC2D1"; FillOk2 = "#FF8FAB"
    FillWarn1 = "#F7BCA4"; FillWarn2 = "#E89D84"
    FillCrit1 = "#FF7F9F"; FillCrit2 = "#E0527B"
    OkColor = "#FF9BB4"; OkBg = "#29FF8FAB"; OkBorder = "#66FF8FAB"
    WarnColor = "#F7BCA4"; WarnBg = "#26F7BCA4"; WarnBorder = "#66F7BCA4"
    CritColor = "#FF7F9F"; CritBg = "#2EE0527B"; CritBorder = "#88E0527B"
    AccentBg = "#FF8FAB"; AccentFg = "#2B0D18"; AccentBorder = "#FFA6BE"
    ChipOnBg = "#29FF8FAB"; ChipOnFg = "#FF9BB4"; ChipOnBorder = "#7C3F59"
    ChipLockBg = "#26F7BCA4"; ChipLockFg = "#F7BCA4"; ChipLockBorder = "#E89D84"
    KeepOnBg = "#29FF8FAB"; KeepOnFg = "#FFA6BE"; KeepOnBorder = "#7C3F59"
    KeepOffBg = "#301A24"; KeepOffFg = "#C48EA2"; KeepOffBorder = "#5C2E42"
    IconBg = "#301A24"; IconFg = "#FCEAF0"; IconBorder = "#5C2E42"
    SecBtnBg = "#301A24"; SecBtnFg = "#FCEAF0"; SecBtnBorder = "#7C3F59"
    TtlOk = "#FFA6BE"; TtlWarn = "#F7BCA4"; TtlCrit = "#FF7F9F"
    TtlBarOk = "#FF8FAB"; TtlBarWarn = "#F7BCA4"; TtlBarCrit = "#E0527B"
    BorderThick = 1.4
  }
  "classic:light" = @{
    Palette = "classic"; Theme = "light"
    ShellBg = "#FAFFFFFF"; ShellBorder = "#CBD2DC"; ShadowColor = "#0F172A"; ShadowOpacity = 0.16
    HeroBg = "#F2F7FF"; HeroBorderOk = "#BFDBFE"; HeroBorderWarn = "#F59E0B"; HeroBorderCrit = "#F87171"
    TextPrimary = "#0F172A"; TextMuted = "#5B6472"; Divider = "#DDE3EC"
    TrackBg = "#E2E8F0"; TrackBorder = "#94A3B8"
    TickNormal = "#66475569"; TickWarn = "#CCCA8A04"; TickCrit = "#CCDC2626"
    FillOk1 = "#2563EB"; FillOk2 = "#0EA5E9"
    FillWarn1 = "#F59E0B"; FillWarn2 = "#EA580C"
    FillCrit1 = "#EF4444"; FillCrit2 = "#DC2626"
    OkColor = "#166534"; OkBg = "#ECFDF5"; OkBorder = "#BBF7D0"
    WarnColor = "#92400E"; WarnBg = "#FFFBEB"; WarnBorder = "#FDE68A"
    CritColor = "#991B1B"; CritBg = "#FEF2F2"; CritBorder = "#FECACA"
    AccentBg = "#2563EB"; AccentFg = "#FFFFFF"; AccentBorder = "#1D4ED8"
    ChipOnBg = "#ECFDF5"; ChipOnFg = "#166534"; ChipOnBorder = "#86EFAC"
    ChipLockBg = "#FFFBEB"; ChipLockFg = "#92400E"; ChipLockBorder = "#FCD34D"
    KeepOnBg = "#EFF6FF"; KeepOnFg = "#1E40AF"; KeepOnBorder = "#93C5FD"
    KeepOffBg = "#F8FAFC"; KeepOffFg = "#64748B"; KeepOffBorder = "#CBD5E1"
    IconBg = "#F8FAFC"; IconFg = "#334155"; IconBorder = "#CBD5E1"
    SecBtnBg = "#FFFFFF"; SecBtnFg = "#111827"; SecBtnBorder = "#CBD5E1"
    TtlOk = "#1D4ED8"; TtlWarn = "#B45309"; TtlCrit = "#B91C1C"
    TtlBarOk = "#2563EB"; TtlBarWarn = "#F59E0B"; TtlBarCrit = "#EF4444"
    BorderThick = 1.2
  }
  "classic:mocha" = @{
    Palette = "classic"; Theme = "mocha"
    ShellBg = "#F20E0E17"; ShellBorder = "#313244"; ShadowColor = "#000000"; ShadowOpacity = 0.46
    HeroBg = "#161623"; HeroBorderOk = "#313244"; HeroBorderWarn = "#F9E2AF"; HeroBorderCrit = "#F38BA8"
    TextPrimary = "#CDD6F4"; TextMuted = "#9399B2"; Divider = "#313244"
    TrackBg = "#1E1E2E"; TrackBorder = "#45475A"
    TickNormal = "#55CDD6F4"; TickWarn = "#CCF9E2AF"; TickCrit = "#CCF38BA8"
    FillOk1 = "#89B4FA"; FillOk2 = "#94E2D5"
    FillWarn1 = "#FAB387"; FillWarn2 = "#F9E2AF"
    FillCrit1 = "#F38BA8"; FillCrit2 = "#EBA0AC"
    OkColor = "#A6E3A1"; OkBg = "#1FA6E3A1"; OkBorder = "#55A6E3A1"
    WarnColor = "#F9E2AF"; WarnBg = "#1FF9E2AF"; WarnBorder = "#55F9E2AF"
    CritColor = "#F38BA8"; CritBg = "#1FF38BA8"; CritBorder = "#55F38BA8"
    AccentBg = "#CBA6F7"; AccentFg = "#11111B"; AccentBorder = "#CBA6F7"
    ChipOnBg = "#22A6E3A1"; ChipOnFg = "#A6E3A1"; ChipOnBorder = "#55A6E3A1"
    ChipLockBg = "#22F9E2AF"; ChipLockFg = "#F9E2AF"; ChipLockBorder = "#55F9E2AF"
    KeepOnBg = "#2289B4FA"; KeepOnFg = "#89B4FA"; KeepOnBorder = "#5589B4FA"
    KeepOffBg = "#181825"; KeepOffFg = "#9399B2"; KeepOffBorder = "#313244"
    IconBg = "#181825"; IconFg = "#BAC2DE"; IconBorder = "#313244"
    SecBtnBg = "#181825"; SecBtnFg = "#CDD6F4"; SecBtnBorder = "#313244"
    TtlOk = "#89B4FA"; TtlWarn = "#F9E2AF"; TtlCrit = "#F38BA8"
    TtlBarOk = "#89B4FA"; TtlBarWarn = "#F9E2AF"; TtlBarCrit = "#F38BA8"
    BorderThick = 1.2
  }
}

$themeOrder = @("macaron:light", "macaron:mocha", "sakura:light", "sakura:mocha", "classic:light", "classic:mocha")
$initThemeKey = "$initPalette`:$initTheme"
if (-not $themes.Contains($initThemeKey)) { $initThemeKey = "macaron:light" }

$state = @{
  ThemeKey          = $initThemeKey
  Lang              = $initLang
  Expanded          = $false
  LockedOpen        = $false
  PillOnly          = $false
  Topmost           = $initPin
  AutoFollow        = $true
  ActiveConvId      = $initConvId
  LockedConvId      = ""
  LastHostFocusTs   = [int64]0
  LastPrefsSeq      = [int64]-1
  LastFocusSeq      = [int64]-1
  KeepaliveOn       = $false
  KeepaliveUsed     = 0
  KeepaliveMax      = 1
  HasUsage          = $false
  ContextTokens     = 0
  WindowTokens      = 200000
  ContextPct        = 0
  Watermark         = "ok"
  TtlRem            = -1
  TtlMax            = 300
  TtlSyncedAt       = [DateTime]::UtcNow
  TtlStatus         = "cold"
  ContextOpen       = $false
  FocusHoldUntil    = [DateTime]::MinValue
  ConsecutiveErrors = 0
}

if ($isDemoMode) {
  $state.HasUsage = $true
  $state.ContextTokens = 86400
  $state.WindowTokens = 200000
  $state.ContextPct = 43
  $state.Watermark = "ok"
  $state.TtlRem = 222
  $state.TtlMax = 300
  $state.TtlStatus = "warm"
  $state.KeepaliveOn = $true
  $state.KeepaliveUsed = 1
  $state.KeepaliveMax = 3
}

$PILL_W = 276.0
$PILL_H = 36.0
$CARD_W = 350.0
$CARD_H = 196.0

function Get-Text([string]$key) {
  $isZh = ($state.Lang -eq "zh")
  switch ($key) {
    "autoFollow"   { return $(if ($isZh) { "自动跟随" } else { "Auto" }) }
    "locked"       { return $(if ($isZh) { "已锁定" } else { "Locked" }) }
    "keepOn"       { return $(if ($isZh) { "保活: 开" } else { "Warm: ON" }) }
    "keepOff"      { return $(if ($isZh) { "保活: 关" } else { "Warm: OFF" }) }
    "ttlTitle"     { return $(if ($isZh) { "提示词缓存 TTL" } else { "Prompt Cache TTL" }) }
    "ttlExpired"   { return $(if ($isZh) { "已过期" } else { "Expired" }) }
    "ttlCold"      { return $(if ($isZh) { "等待会话" } else { "Waiting" }) }
    "copyPrompt"   { return $(if ($isZh) { "复制交接提示词" } else { "Copy Prompt" }) }
    "copyBrief"    { return $(if ($isZh) { "复制实时简报" } else { "Copy Live Brief" }) }
    "copied"       { return $(if ($isZh) { "✓ 已复制" } else { "✓ Copied" }) }
    "copyFail"     { return $(if ($isZh) { "暂无会话" } else { "No Session" }) }
    "wmOk"         { return "OK" }
    "wmWarn"       { return $(if ($isZh) { "偏高" } else { "HIGH" }) }
    "wmCrit"       { return $(if ($isZh) { "危急" } else { "HOT" }) }
    "tipAuto"      { return $(if ($isZh) { "点击切换：自动跟随最新会话 / 锁定当前会话" } else { "Toggle Auto-Follow / Lock current conversation" }) }
    "tipKeep"      { return $(if ($isZh) { "开关当前会话提示词缓存自动保活" } else { "Toggle automatic cache keepalive for current session" }) }
    "tipLock"      { return $(if ($isZh) { "切换：悬停自动收起 / 锁定展开卡片" } else { "Toggle hover auto-collapse / pin expanded card" }) }
    "tipTheme"     { return $(if ($isZh) { "切换配色（马卡龙 / 樱花粉雪 / 经典 · 浅/深）" } else { "Cycle themes (Macaron / Sakura / Classic)" }) }
    "tipRefresh"   { return $(if ($isZh) { "立即刷新上下文与缓存数据" } else { "Refresh telemetry now" }) }
    "tipClose"     { return $(if ($isZh) { "关闭灵动岛小窗" } else { "Close companion island" }) }
    default        { return $key }
  }
}

function Format-CompactTokens([int]$tok) {
  if ($tok -le 0) { return "0" }
  if ($tok -ge 100000) { return ("{0}k" -f [Math]::Round($tok / 1000.0)) }
  if ($tok -ge 1000) { return ("{0:0.0}k" -f ($tok / 1000.0)) }
  return "$tok"
}

function Format-Ttl([int]$sec) {
  if ($sec -le 0) { return "00:00" }
  $m = [int][Math]::Floor($sec / 60)
  $s = $sec % 60
  return ("{0:00}:{1:00}" -f $m, $s)
}

function Invoke-ApiPost([string]$route, [hashtable]$payload = @{}) {
  if ($isDemoMode -or -not $apiBase) { return $null }
  $uri = "$apiBase$route"
  $headers = @{ "Content-Type" = "application/json" }
  if ($apiToken) { $headers["X-Agy-Dart-Token"] = $apiToken }
  $json = $payload | ConvertTo-Json -Compress -Depth 6
  try {
    return Invoke-RestMethod -Uri $uri -Method Post -Headers $headers -Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 2
  } catch {
    return $null
  }
}

function Recalibrate-CardHeight {
  $prevVis = $el["ExpandedView"].Visibility
  $el["ExpandedView"].Visibility = "Visible"
  $bt = $el["IslandShell"].BorderThickness.Top + $el["IslandShell"].BorderThickness.Bottom
  $el["ExpandedView"].Measure((New-Object System.Windows.Size(($CARD_W - $bt), [double]::PositiveInfinity)))
  $needed = [Math]::Ceiling($el["ExpandedView"].DesiredSize.Height + $bt + 2.0)
  if ($needed -gt 160.0) {
    $script:CARD_H = $needed
    if ($state.Expanded) {
      $el["IslandShell"].BeginAnimation([System.Windows.FrameworkElement]::HeightProperty, $null)
      $el["IslandShell"].Height = $script:CARD_H
      Update-RoundedClip
    }
  }
  $el["ExpandedView"].Visibility = $prevVis
}

function Update-RoundedClip {
  $w = $el["IslandInnerGrid"].ActualWidth
  $h = $el["IslandInnerGrid"].ActualHeight
  if ($w -le 2 -or $h -le 2) { return }
  $r = [Math]::Max(0.0, $el["IslandShell"].CornerRadius.TopLeft - $el["IslandShell"].BorderThickness.Left)
  $geo = New-Object System.Windows.Media.RectangleGeometry
  $geo.Rect = New-Object System.Windows.Rect(0, 0, $w, $h)
  $geo.RadiusX = $r
  $geo.RadiusY = $r
  $el["IslandInnerGrid"].Clip = $geo
}

function Position-Window([string]$pos) {
  $wa = [System.Windows.SystemParameters]::WorkArea
  if ($pos -eq "top-right") {
    $window.Left = [Math]::Max($wa.Left, $wa.Right - $window.Width - 6)
    $window.Top  = $wa.Top + 4
  } else {
    $window.Left = $wa.Left + (($wa.Width - $window.Width) / 2.0)
    $window.Top  = $wa.Top + 2
  }
}

$btnFeedbackTimer = New-Object System.Windows.Threading.DispatcherTimer
$btnFeedbackTimer.Interval = [TimeSpan]::FromMilliseconds(1600)
$btnFeedbackTimer.Add_Tick({
  $btnFeedbackTimer.Stop()
  $el["CopyPromptBtn"].Content = Get-Text "copyPrompt"
  $el["CopyBriefBtn"].Content = Get-Text "copyBrief"
})

function Flash-ButtonText([string]$btnKey, [string]$tempText) {
  $el["CopyPromptBtn"].Content = Get-Text "copyPrompt"
  $el["CopyBriefBtn"].Content = Get-Text "copyBrief"
  $el[$btnKey].Content = $tempText
  $btnFeedbackTimer.Stop()
  $btnFeedbackTimer.Start()
}

function Apply-VisualState {
  $t = $themes[$state.ThemeKey]
  $pct = [Math]::Max(0, [Math]::Min(100, [int]$state.ContextPct))

  # Live wall-clock TTL interpolation between polls
  $liveTtl = $state.TtlRem
  if ($liveTtl -gt 0 -and -not $isDemoMode) {
    $elapsed = [int][Math]::Floor(([DateTime]::UtcNow - $state.TtlSyncedAt).TotalSeconds)
    $liveTtl = [Math]::Max(0, $liveTtl - $elapsed)
  }

  # Tooltips & localized static labels
  $el["AutoFollowBtn"].ToolTip = Get-Text "tipAuto"
  $el["KeepaliveToggleBtn"].ToolTip = Get-Text "tipKeep"
  $el["LockExpandBtn"].ToolTip = Get-Text "tipLock"
  $el["ThemeBtn"].ToolTip = Get-Text "tipTheme"
  $el["RefreshBtn"].ToolTip = Get-Text "tipRefresh"
  $el["CloseBtn"].ToolTip = Get-Text "tipClose"
  $el["TtlLabel"].Text = Get-Text "ttlTitle"
  if (-not $btnFeedbackTimer.IsEnabled) {
    $el["CopyPromptBtn"].Content = Get-Text "copyPrompt"
    $el["CopyBriefBtn"].Content = Get-Text "copyBrief"
  }

  # Shell & shadow
  $el["IslandShell"].Background = New-Brush $t.ShellBg
  $el["IslandShell"].BorderBrush = New-Brush $t.ShellBorder
  $el["IslandShell"].BorderThickness = New-Object System.Windows.Thickness($t.BorderThick)
  $el["IslandShadow"].Color = [System.Windows.Media.ColorConverter]::ConvertFromString($t.ShadowColor)
  $el["IslandShadow"].Opacity = $t.ShadowOpacity

  # Level-dependent thermometer liquid & badge colors
  if ($state.Watermark -eq "critical") {
    $dotColor = $t.CritColor; $badgeBg = $t.CritBg; $badgeBorder = $t.CritBorder; $heroBorder = $t.HeroBorderCrit
    $liquidStart = $t.FillCrit1
    $fillGrad = New-HGrad $t.FillCrit1 $t.FillCrit2
    $wmLabel = Get-Text "wmCrit"
  } elseif ($state.Watermark -eq "warn") {
    $dotColor = $t.WarnColor; $badgeBg = $t.WarnBg; $badgeBorder = $t.WarnBorder; $heroBorder = $t.HeroBorderWarn
    $liquidStart = $t.FillWarn1
    $fillGrad = New-HGrad $t.FillWarn1 $t.FillWarn2
    $wmLabel = Get-Text "wmWarn"
  } else {
    $dotColor = $t.OkColor; $badgeBg = $t.OkBg; $badgeBorder = $t.OkBorder; $heroBorder = $t.HeroBorderOk
    $liquidStart = $t.FillOk1
    $fillGrad = New-HGrad $t.FillOk1 $t.FillOk2
    $wmLabel = Get-Text "wmOk"
  }

  $bulbBrush = New-Brush $liquidStart
  $trackBgBrush = New-Brush $t.TrackBg
  $trackBorderBrush = New-Brush $t.TrackBorder
  $tickNorm = New-Brush $t.TickNormal
  $tickWarn = New-Brush $t.TickWarn
  $tickCrit = New-Brush $t.TickCrit

  # Pill visuals
  $el["PillStatusDot"].Fill = New-Brush $dotColor
  $el["PillTokensText"].Text = if ($state.HasUsage) { Format-CompactTokens $state.ContextTokens } else { "--" }
  $el["PillTokensText"].Foreground = New-Brush $t.TextPrimary
  $el["PillPctText"].Text = if ($state.HasUsage) { "$pct%" } else { "" }
  $el["PillPctText"].Foreground = New-Brush $t.TextMuted

  $el["PillTrack"].Background = $trackBgBrush
  $el["PillTrack"].BorderBrush = $trackBorderBrush
  $el["PillThermBulbOuter"].Fill = $trackBgBrush
  $el["PillThermBulbOuter"].Stroke = $trackBorderBrush
  $el["PillThermBulbFill"].Fill = $bulbBrush
  $el["PillThermNeck"].Fill = $bulbBrush
  $el["PillFill"].Background = $fillGrad
  $pillTubeW = if ($el["PillTrackInner"].ActualWidth -gt 10) { $el["PillTrackInner"].ActualWidth } else { 52.0 }
  $el["PillFill"].Width = if ($state.HasUsage) { [Math]::Max(4.0, [Math]::Round($pillTubeW * $pct / 100.0)) } else { 4.0 }
  $el["PillTick1"].Background = $tickNorm
  $el["PillTick2"].Background = $tickNorm
  $el["PillTick3"].Background = $tickWarn

  $el["PillDivider"].Background = New-Brush $t.Divider
  $el["PillTtlPrefix"].Foreground = New-Brush $t.TextMuted

  $ttlRatio = if ($liveTtl -gt 0 -and $state.TtlMax -gt 0) { [Math]::Max(0.0, [Math]::Min(1.0, $liveTtl / [double]$state.TtlMax)) } else { 0.0 }
  $ttlHex = if ($liveTtl -lt 0) { $t.TextMuted } elseif ($liveTtl -le 45) { $t.TtlCrit } elseif ($liveTtl -le 90) { $t.TtlWarn } else { $t.TtlOk }
  $ttlBarHex = if ($liveTtl -le 0) { $t.TtlBarCrit } elseif ($liveTtl -le 45) { $t.TtlBarCrit } elseif ($liveTtl -le 90) { $t.TtlBarWarn } else { $t.TtlBarOk }
  $el["PillTtlText"].Text = if ($liveTtl -lt 0) { "--:--" } elseif ($liveTtl -eq 0) { "00:00" } else { Format-Ttl $liveTtl }
  $el["PillTtlText"].Foreground = New-Brush $ttlHex
  $el["PillKeepaliveIcon"].Fill = if ($state.KeepaliveOn) { New-Brush $t.KeepOnFg } else { New-Brush $t.TextMuted }

  # Top micro chips
  if ($state.AutoFollow) {
    $el["AutoFollowBtn"].Content = Get-Text "autoFollow"
    $el["AutoFollowBtn"].Background = New-Brush $t.ChipOnBg
    $el["AutoFollowBtn"].Foreground = New-Brush $t.ChipOnFg
    $el["AutoFollowBtn"].BorderBrush = New-Brush $t.ChipOnBorder
  } else {
    $el["AutoFollowBtn"].Content = Get-Text "locked"
    $el["AutoFollowBtn"].Background = New-Brush $t.ChipLockBg
    $el["AutoFollowBtn"].Foreground = New-Brush $t.ChipLockFg
    $el["AutoFollowBtn"].BorderBrush = New-Brush $t.ChipLockBorder
  }

  if ($state.KeepaliveOn) {
    $el["KeepaliveGroup"].Background = New-Brush $t.KeepOnBg
    $el["KeepaliveGroup"].BorderBrush = New-Brush $t.KeepOnBorder
    $el["KeepaliveToggleBtn"].Content = Get-Text "keepOn"
    $el["KeepaliveToggleBtn"].Foreground = New-Brush $t.KeepOnFg
    $el["KeepaliveMaxText"].Foreground = New-Brush $t.KeepOnFg
    $el["KeepaliveMinusBtn"].Foreground = New-Brush $t.KeepOnFg
    $el["KeepalivePlusBtn"].Foreground = New-Brush $t.KeepOnFg
    $el["KeepaliveSep"].Background = New-Brush $t.KeepOnBorder
  } else {
    $el["KeepaliveGroup"].Background = New-Brush $t.KeepOffBg
    $el["KeepaliveGroup"].BorderBrush = New-Brush $t.KeepOffBorder
    $el["KeepaliveToggleBtn"].Content = Get-Text "keepOff"
    $el["KeepaliveToggleBtn"].Foreground = New-Brush $t.KeepOffFg
    $el["KeepaliveMaxText"].Foreground = New-Brush $t.KeepOffFg
    $el["KeepaliveMinusBtn"].Foreground = New-Brush $t.KeepOffFg
    $el["KeepalivePlusBtn"].Foreground = New-Brush $t.KeepOffFg
    $el["KeepaliveSep"].Background = New-Brush $t.KeepOffBorder
  }
  $el["KeepaliveMaxText"].Text = "×$($state.KeepaliveMax)"

  # Micro icon buttons
  $iconBg = New-Brush $t.IconBg
  $iconFg = New-Brush $t.IconFg
  $iconBorder = New-Brush $t.IconBorder

  foreach ($bName in @("ThemeBtn", "RefreshBtn", "CloseBtn")) {
    $el[$bName].Background = $iconBg
    $el[$bName].BorderBrush = $iconBorder
  }
  $el["ThemeIconRing"].Stroke = $iconFg
  $el["ThemeIconHalf"].Fill = $iconFg
  $el["RefreshIcon"].Stroke = $iconFg
  $el["CloseIcon"].Stroke = $iconFg

  if ($state.LockedOpen) {
    $el["LockExpandBtn"].Background = New-Brush $t.AccentBg
    $el["LockExpandBtn"].BorderBrush = New-Brush $t.AccentBorder
    $el["LockExpandIcon"].Stroke = New-Brush $t.AccentFg
  } else {
    $el["LockExpandBtn"].Background = $iconBg
    $el["LockExpandBtn"].BorderBrush = $iconBorder
    $el["LockExpandIcon"].Stroke = $iconFg
  }

  # Hero box + Thermometer Gauge
  $el["HeroBox"].Background = New-Brush $t.HeroBg
  $el["HeroBox"].BorderBrush = New-Brush $heroBorder
  $el["HeroLabel"].Foreground = New-Brush $t.TextMuted
  $winK = [Math]::Max(1, [Math]::Round($state.WindowTokens / 1000.0))
  $el["HeroTokens"].Text = if ($state.HasUsage) { "$(Format-CompactTokens $state.ContextTokens) / ${winK}k" } else { "0 / ${winK}k" }
  $el["HeroTokens"].Foreground = New-Brush $t.TextPrimary

  $el["PctPill"].Background = New-Brush $t.IconBg
  $el["PctPill"].BorderBrush = New-Brush $t.Divider
  $el["HeroPct"].Text = "$pct%"
  $el["HeroPct"].Foreground = New-Brush $t.TextPrimary

  $el["WatermarkPill"].Background = New-Brush $badgeBg
  $el["WatermarkPill"].BorderBrush = New-Brush $badgeBorder
  $el["HeroWatermark"].Text = $wmLabel
  $el["HeroWatermark"].Foreground = New-Brush $dotColor

  $el["HeroTrack"].Background = $trackBgBrush
  $el["HeroTrack"].BorderBrush = $trackBorderBrush
  $el["ThermBulbOuter"].Fill = $trackBgBrush
  $el["ThermBulbOuter"].Stroke = $trackBorderBrush
  $el["ThermBulbFill"].Fill = $bulbBrush
  $el["ThermNeckBridge"].Fill = $bulbBrush
  $el["HeroFill"].Background = $fillGrad
  $heroTubeW = if ($el["HeroTrackInner"].ActualWidth -gt 40) { $el["HeroTrackInner"].ActualWidth } else { 286.0 }
  $el["HeroFill"].Width = if ($state.HasUsage) { [Math]::Max(8.0, [Math]::Round($heroTubeW * $pct / 100.0)) } else { 6.0 }

  foreach ($tk in @("Tick1", "Tick2", "Tick3", "Tick4", "Tick5")) { $el[$tk].Background = $tickNorm }
  $el["Tick6"].Background = $tickWarn
  $el["Tick7"].Background = $tickCrit

  # TTL bar
  $el["TtlLabel"].Foreground = New-Brush $t.TextMuted
  $isZh = ($state.Lang -eq "zh")
  $kaDesc = if ($state.KeepaliveOn) {
    if ($isZh) { "保活 $($state.KeepaliveUsed)/$($state.KeepaliveMax)" } else { "Warm $($state.KeepaliveUsed)/$($state.KeepaliveMax)" }
  } else {
    if ($isZh) { "保活关" } else { "Warm OFF" }
  }
  if ($liveTtl -lt 0) {
    $el["TtlValueText"].Text = "$(Get-Text 'ttlCold') · $kaDesc"
  } elseif ($liveTtl -eq 0) {
    $el["TtlValueText"].Text = "$(Get-Text 'ttlExpired') · $kaDesc"
  } else {
    $remLabel = if ($isZh) { "剩 $(Format-Ttl $liveTtl)" } else { "$(Format-Ttl $liveTtl) left" }
    $el["TtlValueText"].Text = "$remLabel · $kaDesc"
  }
  $el["TtlValueText"].Foreground = New-Brush $ttlHex
  $el["TtlTrack"].Background = $trackBgBrush
  $el["TtlTrack"].BorderBrush = $trackBorderBrush
  $el["TtlFill"].Background = New-Brush $ttlBarHex
  $ttlTrackW = if ($el["TtlTrack"].ActualWidth -gt 40) { $el["TtlTrack"].ActualWidth - 2.0 } else { 318.0 }
  $el["TtlFill"].Width = if ($liveTtl -gt 0) { [Math]::Max(4.0, [Math]::Round($ttlTrackW * $ttlRatio)) } else { 0.0 }

  # Handoff buttons
  $el["CopyPromptBtn"].Background = New-Brush $t.AccentBg
  $el["CopyPromptBtn"].Foreground = New-Brush $t.AccentFg
  $el["CopyPromptBtn"].BorderBrush = New-Brush $t.AccentBorder

  $el["CopyBriefBtn"].Background = New-Brush $t.SecBtnBg
  $el["CopyBriefBtn"].Foreground = New-Brush $t.SecBtnFg
  $el["CopyBriefBtn"].BorderBrush = New-Brush $t.SecBtnBorder
}

function Resolve-TargetConvId {
  if (-not $state.AutoFollow -and $state.LockedConvId) { return $state.LockedConvId }
  return $state.ActiveConvId
}

function Poll-Telemetry {
  if ($isDemoMode) { return }

  # 1. Sync popout status (theme, palette, alwaysOnTop, focus pulse, lastHostFocused)
  $status = Invoke-ApiPost "/api/popout" @{ action = "status" }
  if (-not $status -or -not $status.ok) {
    $state.ConsecutiveErrors++
    if ($state.ConsecutiveErrors -ge 12) {
      # Companion server shut down; exit cleanly so no orphan overlay remains
      $window.Close()
    }
    return
  }
  $state.ConsecutiveErrors = 0

  if ($status.PSObject.Properties["alwaysOnTop"] -and ($null -ne $status.alwaysOnTop)) {
    $nextPin = [bool]$status.alwaysOnTop
    if ($state.Topmost -ne $nextPin) {
      $state.Topmost = $nextPin
      $window.Topmost = $nextPin
    }
  }
  if ($status.PSObject.Properties["prefsSeq"] -and ($null -ne $status.prefsSeq)) {
    $pSeq = [int64]$status.prefsSeq
    if ($state.LastPrefsSeq -ge 0 -and $pSeq -gt $state.LastPrefsSeq) {
      $sPal = if ($status.palette) { [string]$status.palette } else { $themes[$state.ThemeKey].Palette }
      $sThm = if ($status.theme) { [string]$status.theme } else { $themes[$state.ThemeKey].Theme }
      $k = "$($sPal.ToLowerInvariant()):$($sThm.ToLowerInvariant())"
      if ($themes.Contains($k)) { $state.ThemeKey = $k }
      if ($status.PSObject.Properties["lang"] -and $status.lang) {
        $sLang = ([string]$status.lang).Trim().ToLowerInvariant()
        if (($sLang -eq "zh" -or $sLang -eq "en") -and $state.Lang -ne $sLang) {
          $state.Lang = $sLang
          Apply-VisualState
          Recalibrate-CardHeight
        }
      }
    }
    $state.LastPrefsSeq = $pSeq
  }
  if ($status.PSObject.Properties["focusSeq"] -and ($null -ne $status.focusSeq)) {
    $fSeq = [int64]$status.focusSeq
    if ($state.LastFocusSeq -ge 0 -and $fSeq -gt $state.LastFocusSeq) {
      $window.Topmost = $true
      $window.Activate() | Out-Null
      $window.Topmost = $state.Topmost
      $state.FocusHoldUntil = [DateTime]::UtcNow.AddSeconds(2.5)
      Set-IslandExpanded $true
    }
    $state.LastFocusSeq = $fSeq
  }

  # 2. Watchdog session discovery for Auto-Follow arbitration
  $wdBody = @{ scope = "conversation" }
  $curTarget = Resolve-TargetConvId
  if ($curTarget) { $wdBody["conversationId"] = $curTarget }
  $wd = Invoke-ApiPost "/api/watchdog" $wdBody
  if ($wd -and $state.AutoFollow) {
    $bestId = ""
    $bestTs = [int64]0
    $hf = if ($wd.lastHostFocused) { $wd.lastHostFocused } elseif ($status.lastHostFocused) { $status.lastHostFocused } else { $null }
    if ($hf -and $hf.conversationId) {
      $hfTs = if ($hf.ts) { [int64]$hf.ts } else { 0 }
      if ($hfTs -ge $bestTs) {
        $bestTs = $hfTs
        $bestId = [string]$hf.conversationId
      }
    }
    if ($wd.sessions) {
      foreach ($s in @($wd.sessions)) {
        if (-not $s -or $s.isSubagent -eq $true -or -not $s.conversationId) { continue }
        $sTs = if ($s.lastActivityTs) { [int64]$s.lastActivityTs } else { 0 }
        $isActivePhase = ($s.phase -eq "LLM_INFLIGHT" -or $s.phase -eq "TOOL_RUNNING" -or $s.phase -eq "THINKING")
        if ($isActivePhase -and $sTs -gt $bestTs) {
          $bestTs = $sTs
          $bestId = [string]$s.conversationId
        } elseif (-not $bestId -and $sTs -gt $bestTs) {
          $bestTs = $sTs
          $bestId = [string]$s.conversationId
        }
      }
    }
    if ($bestId) { $state.ActiveConvId = $bestId }
  }

  # 3. Cache-diag telemetry for context thermometer + TTL + keepalive
  $diagBody = @{ scope = "conversation" }
  $diagTarget = Resolve-TargetConvId
  if ($diagTarget) { $diagBody["conversationId"] = $diagTarget }
  $kv = Invoke-ApiPost "/api/cache-diag" $diagBody
  if ($kv) {
    if ($kv.ttlKeepalive) {
      $state.KeepaliveOn = [bool]$kv.ttlKeepalive.enabled
      $state.KeepaliveUsed = if ($null -ne $kv.ttlKeepalive.usedCount) { [int]$kv.ttlKeepalive.usedCount } else { 0 }
      $m = if ($null -ne $kv.ttlKeepalive.maxCount) { [int]$kv.ttlKeepalive.maxCount } else { 1 }
      $state.KeepaliveMax = [Math]::Max(1, [Math]::Min(20, $m))
    }
    $winTok = if ($kv.modelProfile -and $kv.modelProfile.windowTokens) { [int]$kv.modelProfile.windowTokens } else { 200000 }
    if ($winTok -le 0) { $winTok = 200000 }
    $state.WindowTokens = $winTok

    if ($kv.transcriptFound -and $kv.turnsWithUsage) {
      $state.HasUsage = $true
      $curTok = if ($null -ne $kv.currentContextTokens) { [int]$kv.currentContextTokens } else { 0 }
      $state.ContextTokens = [Math]::Max(0, $curTok)
      $state.ContextPct = [Math]::Max(0, [Math]::Min(100, [int][Math]::Round(($state.ContextTokens * 100.0) / $winTok)))
      $wm = if ($kv.watermark) { ([string]$kv.watermark).ToLowerInvariant() } else { "ok" }
      $state.Watermark = if ($wm -eq "critical" -or $wm -eq "warn") { $wm } else { "ok" }
      $ttlMax = if ($kv.cacheTtlSec) { [int]$kv.cacheTtlSec } elseif ($kv.estimatedTtlSec) { [int]$kv.estimatedTtlSec } else { 300 }
      $state.TtlMax = [Math]::Max(30, $ttlMax)
      if ($null -ne $kv.ttlRemainingSec) {
        $state.TtlRem = [Math]::Max(0, [int][Math]::Floor([double]$kv.ttlRemainingSec))
        $state.TtlSyncedAt = [DateTime]::UtcNow
      } else {
        $state.TtlRem = -1
      }
    } else {
      $state.HasUsage = $false
      $state.ContextTokens = 0
      $state.ContextPct = 0
      $state.Watermark = "ok"
      $state.TtlRem = -1
    }
  }

  Apply-VisualState
}

function Build-PromptFromHandoff($snap) {
  if (-not $snap) { return "" }
  $isZh = ($state.Lang -eq "zh")
  $a = $snap.anchors
  if (-not $a -or $a.confirmed -ne $true) {
    if ($snap.markdown) { return [string]$snap.markdown }
    return ""
  }
  $lines = New-Object System.Collections.Generic.List[string]
  if ($isZh) {
    $lines.Add("请基于以下最新事实锚点，用简洁精炼的中文交接当前会话现场与下一步计划：")
  } else {
    $lines.Add("Please hand off this session concisely using the verified anchors below:")
  }
  if ($a.conversationId) { $lines.Add($(if ($isZh) { "- 会话 ID：``$($a.conversationId)``" } else { "- Conversation: ``$($a.conversationId)``" })) }
  if ($a.workspace) { $lines.Add($(if ($isZh) { "- 工作区：``$($a.workspace)``" } else { "- Workspace: ``$($a.workspace)``" })) }
  if ($a.branch) { $lines.Add($(if ($isZh) { "- Git 分支：``$($a.branch)``" } else { "- Git Branch: ``$($a.branch)``" })) }
  if ($a.gitHead) { $lines.Add($(if ($isZh) { "- Git HEAD：``$($a.gitHead)``（脏条目：$($a.gitDirtyEntries)）" } else { "- Git HEAD: ``$($a.gitHead)`` (dirty: $($a.gitDirtyEntries))" })) }
  if ($a.nextTasks -and @($a.nextTasks).Count -gt 0) {
    $joined = (@($a.nextTasks) -join $(if ($isZh) { "；" } else { "; " }))
    $lines.Add($(if ($isZh) { "- 待办任务：$joined" } else { "- Next Tasks: $joined" }))
  }
  if ($a.modifiedFiles -and @($a.modifiedFiles).Count -gt 0) {
    $fList = (@($a.modifiedFiles) | ForEach-Object { "``$_``" }) -join ", "
    $lines.Add($(if ($isZh) { "- 涉及文件：$fList" } else { "- Modified Files: $fList" }))
  }
  return ($lines -join "`n")
}

$el["IslandInnerGrid"].Add_SizeChanged({ Update-RoundedClip })

function Test-PointerInsideShell {
  try {
    if (-not $window.IsVisible) { return $false }
    $shell = $el["IslandShell"]
    $w = $shell.ActualWidth
    $h = $shell.ActualHeight
    if ($w -le 2 -or $h -le 2) { return [bool]$shell.IsMouseOver }
    $pt = [System.Windows.Forms.Cursor]::Position
    $local = $shell.PointFromScreen((New-Object System.Windows.Point($pt.X, $pt.Y)))
    return ($local.X -ge -6.0 -and $local.X -le ($w + 6.0) -and $local.Y -ge -6.0 -and $local.Y -le ($h + 6.0))
  } catch {
    return [bool]$el["IslandShell"].IsMouseOver
  }
}

function Schedule-CollapseIfPointerOutside {
  if (-not $state.Expanded -or $state.LockedOpen -or $state.ContextOpen) { return }
  if ([DateTime]::UtcNow -lt $state.FocusHoldUntil) { return }
  if (-not (Test-PointerInsideShell)) {
    if (-not $collapseTimer.IsEnabled) {
      $collapseTimer.Start()
    }
  }
}

function Set-IslandExpanded([bool]$expand) {
  if ($expand -and $state.PillOnly -and -not $state.LockedOpen) { return }
  if ($state.Expanded -eq $expand) { return }
  $state.Expanded = $expand
  if (-not $expand) {
    $state.FocusHoldUntil = [DateTime]::MinValue
    $collapseTimer.Stop()
  }

  $ease = New-Object System.Windows.Media.Animation.CubicEase
  $ease.EasingMode = [System.Windows.Media.Animation.EasingMode]::EaseOut
  $dur = [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(200))
  $fadeDur = [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(140))

  $targetW = if ($expand) { $CARD_W } else { $PILL_W }
  $targetH = if ($expand) { $CARD_H } else { $PILL_H }
  $el["IslandShell"].CornerRadius = if ($expand) { New-Object System.Windows.CornerRadius(22) } else { New-Object System.Windows.CornerRadius(18) }

  $animW = New-Object System.Windows.Media.Animation.DoubleAnimation($targetW, $dur)
  $animW.EasingFunction = $ease
  $animH = New-Object System.Windows.Media.Animation.DoubleAnimation($targetH, $dur)
  $animH.EasingFunction = $ease

  $el["IslandShell"].BeginAnimation([System.Windows.FrameworkElement]::WidthProperty, $animW)
  $el["IslandShell"].BeginAnimation([System.Windows.FrameworkElement]::HeightProperty, $animH)

  if ($expand) {
    $el["PillView"].Visibility = "Collapsed"
    $el["PillView"].Opacity = 0
    $el["ExpandedView"].Visibility = "Visible"
    $fadeIn = New-Object System.Windows.Media.Animation.DoubleAnimation(0.0, 1.0, $fadeDur)
    $el["ExpandedView"].BeginAnimation([System.Windows.UIElement]::OpacityProperty, $fadeIn)
  } else {
    $el["ExpandedView"].Visibility = "Collapsed"
    $el["ExpandedView"].Opacity = 0
    $el["PillView"].Visibility = "Visible"
    $fadeIn = New-Object System.Windows.Media.Animation.DoubleAnimation(0.0, 1.0, $fadeDur)
    $el["PillView"].BeginAnimation([System.Windows.UIElement]::OpacityProperty, $fadeIn)
  }
  Update-RoundedClip
}

$expandTimer = New-Object System.Windows.Threading.DispatcherTimer
$expandTimer.Interval = [TimeSpan]::FromMilliseconds(95)
$expandTimer.Add_Tick({
  $expandTimer.Stop()
  if ($el["IslandShell"].IsMouseOver -and -not $state.PillOnly) {
    Set-IslandExpanded $true
  }
})

$collapseTimer = New-Object System.Windows.Threading.DispatcherTimer
$collapseTimer.Interval = [TimeSpan]::FromMilliseconds(320)
$collapseTimer.Add_Tick({
  $collapseTimer.Stop()
  if (-not $state.LockedOpen -and -not $state.ContextOpen -and -not (Test-PointerInsideShell)) {
    Set-IslandExpanded $false
  }
})

$el["IslandShell"].Add_MouseEnter({
  $collapseTimer.Stop()
  $state.FocusHoldUntil = [DateTime]::MinValue
  if (-not $state.Expanded -and -not $state.PillOnly) {
    $expandTimer.Stop()
    $expandTimer.Start()
  }
})

$el["IslandShell"].Add_MouseLeave({
  $expandTimer.Stop()
  if ($state.Expanded -and -not $state.LockedOpen -and -not $state.ContextOpen) {
    $collapseTimer.Stop()
    $collapseTimer.Start()
  }
})

$window.Add_Deactivated({
  $expandTimer.Stop()
  Schedule-CollapseIfPointerOutside
})

$el["IslandShell"].Add_MouseLeftButtonDown({
  param($sender, $e)
  if ($e.Handled) { return }
  if ($e.ClickCount -eq 2) {
    $e.Handled = $true
    $expandTimer.Stop()
    $collapseTimer.Stop()
    $state.LockedOpen = -not $state.LockedOpen
    if ($state.LockedOpen) {
      $state.PillOnly = $false
      Set-IslandExpanded $true
    } else {
      Schedule-CollapseIfPointerOutside
    }
    Apply-VisualState
    return
  }
  $startL = $window.Left
  $startT = $window.Top
  $expandTimer.Stop()
  $collapseTimer.Stop()
  try { $window.DragMove() } catch {}
  $moved = ([Math]::Abs($window.Left - $startL) -gt 3) -or ([Math]::Abs($window.Top - $startT) -gt 3)
  if (-not $moved -and -not $state.Expanded) {
    $state.PillOnly = $false
    Set-IslandExpanded $true
  } elseif ($state.Expanded) {
    Schedule-CollapseIfPointerOutside
  }
})

$el["AutoFollowBtn"].Add_Click({
  if ($state.AutoFollow) {
    $state.AutoFollow = $false
    $state.LockedConvId = $state.ActiveConvId
  } else {
    $state.AutoFollow = $true
    $state.LockedConvId = ""
  }
  Apply-VisualState
  Poll-Telemetry
})

$el["KeepaliveToggleBtn"].Add_Click({
  $nextEnabled = -not $state.KeepaliveOn
  $state.KeepaliveOn = $nextEnabled
  Apply-VisualState
  $body = @{ action = "setTtlKeepalive"; enabled = $nextEnabled }
  $cid = Resolve-TargetConvId
  if ($cid) { $body["conversationId"] = $cid }
  [void](Invoke-ApiPost "/api/watchdog/action" $body)
  Poll-Telemetry
})

$el["KeepaliveMinusBtn"].Add_Click({
  if ($state.KeepaliveMax -gt 1) {
    $state.KeepaliveMax--
    $state.KeepaliveOn = $true
    Apply-VisualState
    $body = @{ action = "setTtlKeepalive"; maxCount = $state.KeepaliveMax }
    $cid = Resolve-TargetConvId
    if ($cid) { $body["conversationId"] = $cid }
    [void](Invoke-ApiPost "/api/watchdog/action" $body)
  }
})

$el["KeepalivePlusBtn"].Add_Click({
  if ($state.KeepaliveMax -lt 20) {
    $state.KeepaliveMax++
    $state.KeepaliveOn = $true
    Apply-VisualState
    $body = @{ action = "setTtlKeepalive"; maxCount = $state.KeepaliveMax }
    $cid = Resolve-TargetConvId
    if ($cid) { $body["conversationId"] = $cid }
    [void](Invoke-ApiPost "/api/watchdog/action" $body)
  }
})

$el["LockExpandBtn"].Add_Click({
  $state.LockedOpen = -not $state.LockedOpen
  if ($state.LockedOpen) {
    $state.PillOnly = $false
  } else {
    Schedule-CollapseIfPointerOutside
  }
  Apply-VisualState
})

$el["ThemeBtn"].Add_Click({
  $idx = [Array]::IndexOf($themeOrder, $state.ThemeKey)
  $state.ThemeKey = $themeOrder[($idx + 1) % $themeOrder.Count]
  $t = $themes[$state.ThemeKey]
  Apply-VisualState
  [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = $t.Theme; palette = $t.Palette })
})

$el["RefreshBtn"].Add_Click({
  Poll-Telemetry
  Apply-VisualState
})

$el["CopyPromptBtn"].Add_Click({
  if ($isDemoMode) {
    try { [System.Windows.Clipboard]::SetText("[agy-dart] Handoff Prompt Demo") } catch {}
    Flash-ButtonText "CopyPromptBtn" (Get-Text "copied")
    return
  }
  $body = @{ scope = "conversation" }
  $cid = Resolve-TargetConvId
  if ($cid) { $body["conversationId"] = $cid }
  $snap = Invoke-ApiPost "/api/handoff" $body
  $text = Build-PromptFromHandoff $snap
  if ($text) {
    try { [System.Windows.Clipboard]::SetText($text) } catch {}
    Flash-ButtonText "CopyPromptBtn" (Get-Text "copied")
  } else {
    Flash-ButtonText "CopyPromptBtn" (Get-Text "copyFail")
  }
})

$el["CopyBriefBtn"].Add_Click({
  if ($isDemoMode) {
    try { [System.Windows.Clipboard]::SetText("[agy-dart] Live Brief Demo") } catch {}
    Flash-ButtonText "CopyBriefBtn" (Get-Text "copied")
    return
  }
  $body = @{ scope = "conversation" }
  $cid = Resolve-TargetConvId
  if ($cid) { $body["conversationId"] = $cid }
  $snap = Invoke-ApiPost "/api/handoff" $body
  $text = if ($snap -and $snap.markdown) { [string]$snap.markdown } else { "" }
  if ($text) {
    try { [System.Windows.Clipboard]::SetText($text) } catch {}
    Flash-ButtonText "CopyBriefBtn" (Get-Text "copied")
  } else {
    Flash-ButtonText "CopyBriefBtn" (Get-Text "copyFail")
  }
})

$el["CloseBtn"].Add_Click({ $window.Close() })

# Right-click context menu
$ctx = New-Object System.Windows.Controls.ContextMenu
$ctx.FontFamily = New-Object System.Windows.Media.FontFamily("Source Han Sans CN")
$ctx.Add_Opened({ $state.ContextOpen = $true; $collapseTimer.Stop() })
$ctx.Add_Closed({
  $state.ContextOpen = $false
  Schedule-CollapseIfPointerOutside
})

function Add-MenuItem([string]$header, [scriptblock]$action) {
  $mi = New-Object System.Windows.Controls.MenuItem
  $mi.Header = $header
  $mi.Add_Click($action)
  [void]$ctx.Items.Add($mi)
}

Add-MenuItem "灵动岛模式（悬停展开 / 移开收起）" { $state.LockedOpen = $false; $state.PillOnly = $false; Set-IslandExpanded $false; Apply-VisualState }
Add-MenuItem "固定展开卡片（不自动收起）" { $state.LockedOpen = $true; $state.PillOnly = $false; Set-IslandExpanded $true; Apply-VisualState }
Add-MenuItem "仅显示极简胶囊（悬停不展开）" { $state.LockedOpen = $false; $state.PillOnly = $true; Set-IslandExpanded $false; Apply-VisualState }
[void]$ctx.Items.Add((New-Object System.Windows.Controls.Separator))
Add-MenuItem "切换置顶显示 (Always on Top)" {
  $state.Topmost = -not $state.Topmost
  $window.Topmost = $state.Topmost
  [void](Invoke-ApiPost "/api/popout" @{ action = "setAlwaysOnTop"; enabled = $state.Topmost })
}
Add-MenuItem "切换语言：中文 / EN" {
  $state.Lang = if ($state.Lang -eq "zh") { "en" } else { "zh" }
  Apply-VisualState
  Recalibrate-CardHeight
  [void](Invoke-ApiPost "/api/watchdog/action" @{ action = "setUiLang"; lang = $state.Lang })
}
[void]$ctx.Items.Add((New-Object System.Windows.Controls.Separator))
Add-MenuItem "主题：马卡龙浅色 (Macaron Light)" { $state.ThemeKey = "macaron:light"; Apply-VisualState; [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = "light"; palette = "macaron" }) }
Add-MenuItem "主题：马卡龙深色 (Macaron Mocha)" { $state.ThemeKey = "macaron:mocha"; Apply-VisualState; [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = "mocha"; palette = "macaron" }) }
Add-MenuItem "主题：樱花粉雪浅色 (Sakura Light)" { $state.ThemeKey = "sakura:light"; Apply-VisualState; [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = "light"; palette = "sakura" }) }
Add-MenuItem "主题：深莓暗夜樱花 (Sakura Mocha)" { $state.ThemeKey = "sakura:mocha"; Apply-VisualState; [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = "mocha"; palette = "sakura" }) }
Add-MenuItem "主题：经典浅色 (Classic Light)" { $state.ThemeKey = "classic:light"; Apply-VisualState; [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = "light"; palette = "classic" }) }
Add-MenuItem "主题：经典深色 (Classic Mocha)" { $state.ThemeKey = "classic:mocha"; Apply-VisualState; [void](Invoke-ApiPost "/api/popout" @{ action = "setTheme"; theme = "mocha"; palette = "classic" }) }
[void]$ctx.Items.Add((New-Object System.Windows.Controls.Separator))
Add-MenuItem "归位：屏幕顶部居中" { Position-Window "top-center" }
Add-MenuItem "归位：屏幕右上角" { Position-Window "top-right" }
[void]$ctx.Items.Add((New-Object System.Windows.Controls.Separator))
Add-MenuItem "关闭灵动岛小窗" { $window.Close() }

$el["IslandShell"].ContextMenu = $ctx

# 1-second smooth TTL countdown refresh
$uiTickTimer = New-Object System.Windows.Threading.DispatcherTimer
$uiTickTimer.Interval = [TimeSpan]::FromSeconds(1)
$uiTickTimer.Add_Tick({
  if ($isDemoMode -and $state.TtlRem -gt 0) {
    $state.TtlRem--
    if ($state.TtlRem -le 0) { $state.TtlRem = $state.TtlMax }
  }
  Apply-VisualState
  Schedule-CollapseIfPointerOutside
})

# 1.5-second backend telemetry sync
$pollTimer = New-Object System.Windows.Threading.DispatcherTimer
$pollTimer.Interval = [TimeSpan]::FromMilliseconds(1500)
$pollTimer.Add_Tick({ Poll-Telemetry })

$window.Add_Loaded({
  Position-Window $DockPosition
  Apply-VisualState
  Recalibrate-CardHeight
  Update-RoundedClip
  Poll-Telemetry
  $uiTickTimer.Start()
  $pollTimer.Start()
})

$window.Add_Closed({
  $uiTickTimer.Stop()
  $pollTimer.Stop()
  $expandTimer.Stop()
  $collapseTimer.Stop()
  $btnFeedbackTimer.Stop()
  try { $singleMutex.ReleaseMutex() } catch {}
  try { $singleMutex.Dispose() } catch {}
})

[void]$window.ShowDialog()
