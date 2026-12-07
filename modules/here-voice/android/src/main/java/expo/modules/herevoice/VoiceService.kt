package expo.modules.herevoice

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.os.*
import android.media.AudioManager

// Keeps the existing RN runtime runnable during an explicitly started microphone call.
// No server, token, transcript or conversation state is implemented in Kotlin.
class VoiceService : Service() {
  companion object { var pulse: (() -> Unit)? = null; var stop: ((String) -> Unit)? = null }
  private val handler = Handler(Looper.getMainLooper())
  private val tick = object : Runnable { override fun run() { pulse?.invoke(); handler.postDelayed(this, 100) } }
  private val receiver = object : BroadcastReceiver() { override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_SCREEN_OFF || intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) stop?.invoke("화면이 잠겨 대화를 마쳤어요.")
  } }
  override fun onCreate() {
    super.onCreate()
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel("voice", "음성 대화", NotificationManager.IMPORTANCE_LOW))
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val notification = Notification.Builder(this, "voice").setContentTitle("Here 음성 대화")
      .setContentText("마이크를 사용하고 있어요").setSmallIcon(android.R.drawable.ic_btn_speak_now).setOngoing(true)
    if (launch != null) notification.setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    if (Build.VERSION.SDK_INT >= 29) startForeground(701, notification.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
    else startForeground(701, notification.build())
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(receiver, IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY) }, RECEIVER_NOT_EXPORTED)
    else registerReceiver(receiver, IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY) })
    handler.post(tick)
  }
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_NOT_STICKY
  override fun onTaskRemoved(rootIntent: Intent?) { stop?.invoke("앱이 종료되어 대화를 마쳤어요."); stopSelf() }
  override fun onBind(intent: Intent?) = null
  override fun onDestroy() { handler.removeCallbacks(tick); unregisterReceiver(receiver); super.onDestroy() }
}
