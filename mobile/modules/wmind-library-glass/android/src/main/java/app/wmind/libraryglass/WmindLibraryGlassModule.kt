package app.wmind.libraryglass

import android.app.ActivityManager
import android.content.Context
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.EditText
import android.widget.TextView
import androidx.annotation.RequiresApi
import com.facebook.react.uimanager.util.ReactFindViewUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import kotlin.math.floor
import kotlin.math.sqrt

class WmindLibraryGlassModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WmindLibraryGlass")
    Function("isSupported") {
      val activity = appContext.currentActivity
      Build.VERSION.SDK_INT >= 31 && activity != null &&
        (activity.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager)?.isLowRamDevice == false &&
        (activity.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode == false
    }
    View(LibraryBackdropView::class) {
      Prop("mode") { view: LibraryBackdropView, value: String -> view.mode = value; view.invalidate() }
      Prop("frameSignal") { view: LibraryBackdropView, value: Double -> view.signal = value; view.invalidate() }
    }
  }
}

class LibraryBackdropView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var mode = "header"
  var signal = 0.0
  private var sampling: RegionGlass? = null

  init {
    setWillNotDraw(false)
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (Build.VERSION.SDK_INT < 31 || !canvas.isHardwareAccelerated || width == 0 || height == 0 ||
      !isShown || !hasWindowFocus() || mode == "header" && signal <= 0) return
    if ((context.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode != false) return
    if (sampling == null) sampling = RegionGlass(this)
    sampling?.draw(canvas, mode, signal)
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (!hasWindowFocus) discardSample()
    invalidate()
  }

  override fun onDetachedFromWindow() {
    discardSample()
    super.onDetachedFromWindow()
  }

  private fun discardSample() {
    if (Build.VERSION.SDK_INT >= 31) sampling?.close()
    sampling = null
  }
}

// Only sample the native, currently visible card surfaces and text. No screenshot,
// pixels readback, foreign window, bitmap, input field, Skia or WebView rendering.
@RequiresApi(31)
private class RegionGlass(private val host: View) {
  private val layer = RenderNode("Wmind local glass")
  private val lens = RectF()
  private val mask = Paint().apply { blendMode = BlendMode.DST_IN }
  private val position = IntArray(2)
  private val location = IntArray(2)
  private var last = 0L
  private var cacheWidth = 0
  private var cacheHeight = 0
  private var cacheMode: String? = null
  private var cacheSignal = Double.NaN
  private var lastX = Int.MIN_VALUE
  private var lastY = Int.MIN_VALUE
  private var pending = false
  private var nodes = 0
  private var failed = false

  fun close() { layer.discardDisplayList() }

  fun draw(canvas: Canvas, mode: String, signal: Double) {
    if (failed) return
    val header = mode == "header"
    val opacity = if (header) (signal / 24.0).coerceIn(0.0, 1.0).toFloat() else 1f
    val w = host.width
    val h = host.height
    val scale = (sqrt(65_536.0 / (w.toDouble() * h))).coerceAtMost(0.5).toFloat()
    val smallW = floor(w * scale).toInt().coerceAtLeast(1)
    val smallH = floor(h * scale).toInt().coerceAtLeast(1)
    if (smallW.toLong() * smallH > 65_536) return
    val rebuild = cacheWidth != smallW || cacheHeight != smallH || cacheMode != mode
    try {
      if (rebuild) {
        layer.setPosition(0, 0, smallW, smallH)
        val radius = (if (header) 13f else 6f) * host.resources.displayMetrics.density * scale
        val effect = if (mode == "projection") null else RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
        layer.setRenderEffect(effect)
        cacheWidth = smallW; cacheHeight = smallH; cacheMode = mode
      }

      host.getLocationInWindow(position)
      val changed = signal != cacheSignal || position[0] != lastX || position[1] != lastY
      val now = SystemClock.uptimeMillis()
      val remaining = 32L - (now - last)
      if (rebuild || !layer.hasDisplayList() || changed && remaining <= 0L) {
        val source = ReactFindViewUtil.findView(host.rootView, "wmind-library-native-scene")
        if (source == null || !source.isShown || source.width == 0 || source.windowToken != host.windowToken) return
        pending = false
        nodes = 0
        val recording = layer.beginRecording(smallW, smallH)
        try {
          recording.scale(smallW.toFloat() / w, smallH.toFloat() / h)
          lens.set(position[0].toFloat(), position[1].toFloat(), (position[0] + w).toFloat(), (position[1] + h).toFloat())
          recording.translate(-lens.left, -lens.top)
          drawNative(recording, source, 0, false, false)
        } finally { layer.endRecording() }
        last = now
        cacheSignal = signal; lastX = position[0]; lastY = position[1]
      } else if (changed && !pending) {
        // Settle a final movement, but don't introduce a perpetual redraw loop.
        pending = true
        host.postInvalidateDelayed(remaining.coerceAtLeast(1L))
      }

      val outer = if (header) canvas.saveLayerAlpha(0f, 0f, w.toFloat(), h.toFloat(), (opacity * 255).toInt()) else canvas.save()
      val draw = canvas.save()
      canvas.scale(w.toFloat() / smallW, h.toFloat() / smallH)
      canvas.drawRenderNode(layer)
      canvas.restoreToCount(draw)
      if (header) {
        mask.shader = LinearGradient(0f, 0f, 0f, h.toFloat(),
          intArrayOf(Color.WHITE, Color.WHITE, 0x80FFFFFF.toInt(), Color.TRANSPARENT),
          floatArrayOf(0f, 0.46f, 0.74f, 1f), Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), mask)
      }
      canvas.restoreToCount(outer)
    } catch (_: Exception) {
      // An unavailable renderer means the original translucent gradient remains.
      failed = true
      close()
    }
  }

  private fun drawNative(canvas: Canvas, view: View, depth: Int, insideCard: Boolean, insideCopy: Boolean) {
    if (++nodes > 128 || depth > 16 || view.visibility != View.VISIBLE || view.alpha < 0.05f ||
      view.width <= 0 || view.height <= 0 || view is SurfaceView || view is TextureView ||
      view is WebView || view is EditText || view.javaClass.name.startsWith("com.reactnative.skia.")) return
    val nativeId = view.getTag(com.facebook.react.R.id.view_tag_native_id) as? String
    val card = nativeId == "wmind-glass-card"
    val previewBackground = insideCard && nativeId == "wmind-glass-card-preview"
    val allowCopy = insideCopy || (insideCard && nativeId == "wmind-glass-card-copy")
    view.getLocationInWindow(location)
    val left = location[0].toFloat()
    val top = location[1].toFloat()
    val right = left + view.width
    val bottom = top + view.height
    if (right <= lens.left || left >= lens.right || bottom <= lens.top || top >= lens.bottom) return
    val bound = canvas.save()
    canvas.clipRect(left, top, right, bottom)
    val origin = canvas.save()
    canvas.translate(left, top)
    // Geometry/text only. Preview canvases, input, toolbar, and action controls
    // do not appear even if they share an ancestor of the actual list cards.
    if (card || previewBackground) view.background?.draw(canvas)
    if (allowCopy && view is TextView) view.draw(canvas)
    canvas.restoreToCount(origin)
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        if (nodes >= 128) break
        drawNative(canvas, view.getChildAt(i), depth + 1, card || insideCard, allowCopy)
      }
    }
    canvas.restoreToCount(bound)
  }
}
