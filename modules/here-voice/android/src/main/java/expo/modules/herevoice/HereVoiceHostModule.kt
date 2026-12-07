package expo.modules.herevoice

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import com.oney.WebRTCModule.WebRTCModule
import com.facebook.react.bridge.ReactApplicationContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues

class HereVoiceHostModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private var deadline: Runnable? = null
  private var cleanup: Runnable? = null
  private var inputs: List<String> = emptyList()
  private var peer: Int? = null
  private var output: Pair<Int, String>? = null
  private var active = false
  private var stopping = true
  private var focus: AudioFocusRequest? = null
  private val audio get() = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  private fun stopMedia(reason: String) {
    if (!active) return
    stopping = true; stopHardware()
    beginCleanup()
    sendEvent("onStop", mapOf("reason" to reason))
  }
  private fun stopHardware() {
    val rtc = (appContext.reactContext as? ReactApplicationContext)?.getNativeModule(WebRTCModule::class.java)
    inputs.forEach { rtc?.mediaStreamTrackRelease(it) }
    peer?.let { rtc?.peerConnectionClose(it) }
    inputs = emptyList(); peer = null; output = null
  }
  private fun beginCleanup() {
    stopping = true
    deadline?.let(handler::removeCallbacks); deadline = null
    if (cleanup != null) return
    val task = Runnable { finish() }; cleanup = task; handler.postDelayed(task, 25000)
  }
  private fun finish() {
    stopping = true; stopHardware()
    cleanup?.let(handler::removeCallbacks); cleanup = null
    deadline?.let(handler::removeCallbacks); deadline = null
    appContext.reactContext?.let { it.stopService(Intent(it, VoiceService::class.java)) }
    focus?.let { audio?.abandonAudioFocusRequest(it) }; focus = null
    if (active) audio?.mode = AudioManager.MODE_NORMAL
    active = false; inputs = emptyList(); output = null
  }
  override fun definition() = ModuleDefinition {
    Name("HereVoiceHost")
    Events("onPulse", "onStop")
    OnCreate {
      VoiceService.pulse = { sendEvent("onPulse", emptyMap<String, Any>()) }
      VoiceService.stop = { stopMedia(it) }
    }
    OnDestroy { handler.post { finish(); VoiceService.pulse = null; VoiceService.stop = null } }
    AsyncFunction("requestMicrophone") { true }
    AsyncFunction("begin") {
      val activity: Activity = appContext.currentActivity ?: error("앱을 열고 다시 시작해 주세요.")
      if (activity.isFinishing) error("앱을 열고 다시 시작해 주세요.")
      val audio = audio ?: error("오디오를 사용할 수 없어요.")
      focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setOnAudioFocusChangeListener { change -> if (change < 0) handler.post { stopMedia("다른 오디오가 시작되어 대화를 마쳤어요.") } }.build()
      if (audio.requestAudioFocus(focus!!) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) error("오디오를 사용할 수 없어요.")
      audio.mode = AudioManager.MODE_IN_COMMUNICATION
      active = true; stopping = false
      activity.startForegroundService(Intent(activity, VoiceService::class.java))
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("beginCleanup") { beginCleanup() }.runOnQueue(Queues.MAIN)
    AsyncFunction("finish") { finish() }.runOnQueue(Queues.MAIN)
    Function("armDeadline") { seconds: Double -> handler.post {
      deadline?.let(handler::removeCallbacks)
      if (active) { val task = Runnable { stopMedia("음성 이용 시간이 끝났어요.") }; deadline = task; handler.postDelayed(task, (seconds * 1000).toLong().coerceAtLeast(1)) }
    }; Unit }
    Function("setInputTracks") { ids: List<String>, pcId: Int -> handler.post { inputs = ids; peer = pcId; if (stopping) stopHardware() }; Unit }
    Function("setOutputTrack") { pcId: Int, id: String -> output = Pair(pcId, id) }
    AsyncFunction("protectDatabase") { _: String -> Unit }
    AsyncFunction("readLegacy") { _: String -> mapOf("batches" to emptyList<Any>()) }
    AsyncFunction("finishLegacy") { _: String, _: String -> Unit }
  }
}
