$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = 'c:\Users\pc\Downloads\sanaforwating'
$assets = Join-Path $root 'public\assets'
New-Item -ItemType Directory -Force -Path $assets | Out-Null

# ===== الهوية =====
$bgHex   = '2E1B16'   # الخلفية البنية الداكنة (نفس متغير --ink في menu / theme-color)
$fgHex   = '6AAED0'   # الشكل الأزرق — نفس لون الصورة المرفقة ومتغير --blue في menu
$bgColor = [System.Drawing.ColorTranslator]::FromHtml("#$bgHex")
$fgColor = [System.Drawing.ColorTranslator]::FromHtml("#$fgHex")

# مسار الشعار الرسمي (مأخوذ من sana-logo.svg) — إحداثيات 402×300
# (كان هنا محاولة قديمة عبر AddString — أُزيلت لعدم الحاجة؛ الرسم يتم بدائيًا في New-LogoPath أدناه)

# تحويل مسار SVG الحرفي إلى GraphicsPath عبر وحدات/أقواس: الأشكال (M,H,V,A,Z) — نرسم يدويًا بمكافئ دقيق
function New-LogoPath {
  # FillMode=Alternate (EvenOdd): الفجوتان تُطرحان تلقائيًا دون عكس اتجاه.
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.FillMode = [System.Drawing.Drawing2D.FillMode]::Alternate
  # الجسم الخارجي: مستطيل 347×245 (x:27..374, y:28..273) بزوايا علوية r=19 وسفلية rb=20 — مطابق لـ sana-logo.svg
  $tx = 27.0; $ty = 28.0; $bw = 347.0; $bh = 245.0; $r = 19.0; $rb = 20.0
  $p.AddArc($tx, $ty, 2*$r, 2*$r, 180, 90)
  $p.AddArc($tx + $bw - 2*$r, $ty, 2*$r, 2*$r, 270, 90)
  $p.AddArc($tx + $bw - 2*$rb, $ty + $bh - 2*$rb, 2*$rb, 2*$rb, 0, 90)
  $p.AddArc($tx, $ty + $bh - 2*$rb, 2*$rb, 2*$rb, 90, 90)
  $p.CloseFigure()
  # الفجوتان: مستطيلان بقاعٍ نصف دائري (نصف قطر 21، القاع عند y=168) — تُطرحان بـ EvenOdd
  $gapMidY = 168.0; $gapR = 21.0; $gy = $ty; $gh = $gapMidY - $gapR
  foreach ($cx in 130.5, 265.0) {
    $gx = $cx - 21.0; $gw = 42.0
    $g = New-Object System.Drawing.Drawing2D.GraphicsPath
    $g.AddLine($gx, $gy, $gx + $gw, $gy)
    $g.AddLine($gx + $gw, $gy, $gx + $gw, $gy + $gh)
    $g.AddArc($gx, $gy + $gh, $gw, 2*$gapR, 0, 180)
    $g.CloseFigure()
    $p.AddPath($g, $false)
  }
  return $p
}

function Render-IconPNG {
  param([int]$Size, [double]$Scale, [string]$Path)
  # فائق-الدقة (4x) ثم تصغير عالي الجودة — حواف ناعمة بلا تدرج لوحي
  $SS = 4; $big = $Size * $SS
  $bmp = New-Object System.Drawing.Bitmap($big, $big, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear($bgColor)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  # Scale نسبي لحجم اللوحة: Scale=1 ⇒ العرض الكامل 402 يُسقَط على $big بكسل؛ الشعار موسّط عموديًا
  $s = ($big / 402.0) * $Scale
  $ox = ($big - 402.0 * $s) / 2.0
  $oy = ($big - 300.0 * $s) / 2.0
  $m = New-Object System.Drawing.Drawing2D.Matrix
  $m.Translate($ox, $oy); $m.Scale($s, $s)
  $lp = New-LogoPath; $lp.Transform($m)
  $brush = New-Object System.Drawing.SolidBrush($fgColor)
  $g.FillPath($brush, $lp)
  $g.Dispose()

  $small = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $sg = [System.Drawing.Graphics]::FromImage($small)
  $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $sg.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $sg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $sg.Clear($bgColor)
  $sg.DrawImage($bmp, 0, 0, $Size, $Size)
  $sg.Dispose()
  $small.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $small.Dispose(); $bmp.Dispose(); $lp.Dispose(); $brush.Dispose()
  Write-Host "saved $Path ($Size px, scale=$Scale)"
}

function Render-OG {
  param([string]$Path)
  $W = 1200; $H = 630
  $bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear($bgColor)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  # الشعار موسّط: العرض 760 من 1200 (63%)، والارتفاع 760*300/402 = 567
  $lw = 760.0; $lh = $lw * 300.0 / 402.0
  $ox = ($W - $lw) / 2.0; $oy = ($H - $lh) / 2.0
  $s = $lw / 402.0
  $m = New-Object System.Drawing.Drawing2D.Matrix
  $m.Translate($ox, $oy); $m.Scale($s, $s)
  $lp = New-LogoPath; $lp.Transform($m)
  $brush = New-Object System.Drawing.SolidBrush($fgColor)
  $g.FillPath($brush, $lp)
  $g.Dispose()
  $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose(); $lp.Dispose(); $brush.Dispose()
  Write-Host "saved $Path (1200x630)"
}

function Write-FaviconICO {
  param([string]$Path, [int[]]$Sizes)
  # ICO متعدد المقاسات: رأس ICONDIR + إدخالات PNG مضغوطة لكل مقاس
  $pngs = @{}
  foreach ($sz in $Sizes) {
    $tmp = Join-Path $env:TEMP "sana-ico-$sz.png"
    Render-IconPNG -Size $sz -Scale 0.8 -Path $tmp
    $pngs[$sz] = [System.IO.File]::ReadAllBytes($tmp)
    Remove-Item -LiteralPath $tmp -Force
  }
  $fs = [System.IO.File]::Create($Path)
  $bw = New-Object System.IO.BinaryWriter($fs)
  $bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$Sizes.Count)
  $offset = 6 + 16 * $Sizes.Count
  foreach ($sz in $Sizes) {
    $bytes = $pngs[$sz]
    $dim = if ($sz -ge 256) { 0 } else { $sz }
    $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([UInt16]1); $bw.Write([UInt16]32)
    $bw.Write([UInt32]$bytes.Length); $bw.Write([UInt32]$offset)
    $offset += $bytes.Length
  }
  foreach ($sz in $Sizes) { $bw.Write($pngs[$sz]) }
  $bw.Close(); $fs.Close()
  Write-Host "saved $Path (ICO multi-size: $($Sizes -join ','))"
}

# ===== توليد الأيقونات =====
# المقياس 0.8 = تأطير الصورة الأصلية المرفقة (الشكل ≈69% من العرض مع هامش متنفس متناسق)
# المقياس 0.64 = Maskable: الشكل داخل منطقة الأمان المركزية (80% دائرة) فلا يُقص عند أيقونات أندرويد
Render-IconPNG -Size 192 -Scale 0.8  -Path (Join-Path $assets 'icon-192.png')
Render-IconPNG -Size 512 -Scale 0.8  -Path (Join-Path $assets 'icon-512.png')
Render-IconPNG -Size 180 -Scale 0.8  -Path (Join-Path $assets 'apple-touch-icon.png')
Render-IconPNG -Size 512 -Scale 0.64 -Path (Join-Path $assets 'icon-maskable-512.png')
Render-IconPNG -Size 64  -Scale 0.8  -Path (Join-Path $assets 'favicon-64.png')
Render-OG -Path (Join-Path $assets 'og-image.png')
Write-FaviconICO -Path (Join-Path $assets 'favicon.ico') -Sizes @(16, 32, 48, 64)

# ===== تحديث sana-icon.svg إلى نفس التصميم (شكل رسمي ملوّن بالأزرق على البني بملء كامل) =====
$svgPath = Join-Path $assets 'sana-icon.svg'
$svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 402 402"><rect width="402" height="402" fill="#2E1B16"/><g transform="translate(0,51)"><path fill="#6AAED0" d="M 27 47 A 19 19 0 0 1 46 28 H 96 A 19 19 0 0 1 115 47 V 168 A 21 21 0 0 0 157 168 V 47 A 19 19 0 0 1 176 28 H 225 A 19 19 0 0 1 244 47 V 168 A 21 21 0 0 0 286 168 V 47 A 19 19 0 0 1 305 28 H 355 A 19 19 0 0 1 374 47 V 253 A 20 20 0 0 1 354 273 H 47 A 20 20 0 0 1 27 253 Z"/></g></svg>' + "`n"
[System.IO.File]::WriteAllText($svgPath, $svg, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "saved $svgPath"

Write-Host 'DONE'
