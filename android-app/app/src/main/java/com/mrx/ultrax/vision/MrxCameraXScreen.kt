package com.mrx.ultrax.vision

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.util.Base64
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FlashOff
import androidx.compose.material.icons.filled.FlashOn
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.io.ByteArrayOutputStream

private val VisionBg = Color(0xFF050507)
private val VisionPanel = Color(0xFF0C0C12)
private val VisionCrimson = Color(0xFFE11D48)

data class CapturedCameraSnapshot(
    val bitmap: Bitmap,
    val base64Jpeg: String,
    val width: Int,
    val height: Int
)

/**
 * Полноценный экран камеры MRX ULTRA X — ULTRON Vision на базе CameraX.
 * - Использует lifecycle-aware ProcessCameraProvider.
 * - Переключает основную и фронтальную камеры.
 * - Поддерживает управление вспышкой (если устройство имеет flashUnit).
 * - При закрытии обязательно вызывает cameraProvider.unbindAll().
 * - Отправляет снимок в облачный ИИ ТОЛЬКО после явного согласия пользователя.
 */
@Composable
fun MrxCameraXOverlay(
    useFrontCamera: Boolean,
    onToggleCameraFacing: () -> Unit,
    flashEnabled: Boolean,
    onFlashChanged: (Boolean) -> Unit,
    captureTrigger: Int,
    initialPrompt: String,
    isAnalyzing: Boolean,
    analysisResult: String,
    onClose: () -> Unit,
    onSnapshotReadyForConsent: () -> Unit,
    onAnalyzeConfirmed: (base64Jpeg: String, prompt: String) -> Unit,
    onStatusMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val mainExecutor = remember(context) { ContextCompat.getMainExecutor(context) }

    var cameraProvider by remember { mutableStateOf<ProcessCameraProvider?>(null) }
    var activeCamera by remember { mutableStateOf<Camera?>(null) }
    var imageCapture by remember { mutableStateOf<ImageCapture?>(null) }
    var hasFlash by remember { mutableStateOf(false) }
    var cameraReady by remember { mutableStateOf(false) }
    var cameraError by remember { mutableStateOf("") }
    var lastHandledTrigger by remember { mutableStateOf(captureTrigger) }

    var capturedSnapshot by remember { mutableStateOf<CapturedCameraSnapshot?>(null) }
    var questionText by remember { mutableStateOf(initialPrompt.ifBlank { "Что ты видишь? Опиши объекты, текст и обстановку на русском языке." }) }
    var consentGiven by remember { mutableStateOf(false) }

    LaunchedEffect(initialPrompt) {
        if (initialPrompt.isNotBlank()) {
            questionText = initialPrompt
        }
    }

    val previewView = remember(context) {
        PreviewView(context).apply {
            scaleType = PreviewView.ScaleType.FILL_CENTER
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }
    }

    // Привязка CameraX к жизненному циклу Compose/Activity и переключение линз
    LaunchedEffect(useFrontCamera) {
        cameraReady = false
        cameraError = ""
        val providerFuture = ProcessCameraProvider.getInstance(context)
        providerFuture.addListener({
            try {
                val provider = providerFuture.get()
                cameraProvider = provider
                val preview = Preview.Builder().build().also {
                    it.setSurfaceProvider(previewView.surfaceProvider)
                }
                val capture = ImageCapture.Builder()
                    .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
                    .build()

                val selector = if (useFrontCamera) {
                    CameraSelector.DEFAULT_FRONT_CAMERA
                } else {
                    CameraSelector.DEFAULT_BACK_CAMERA
                }

                provider.unbindAll()
                val cam = provider.bindToLifecycle(lifecycleOwner, selector, preview, capture)
                activeCamera = cam
                imageCapture = capture
                hasFlash = cam.cameraInfo.hasFlashUnit()
                cam.cameraControl.enableTorch(hasFlash && flashEnabled)
                cameraReady = true
            } catch (e: Exception) {
                cameraError = "Ошибка запуска CameraX: ${e.message ?: "неизвестная ошибка"}"
                cameraReady = false
                onStatusMessage(cameraError)
            }
        }, mainExecutor)
    }

    // Управление вспышкой / torch
    LaunchedEffect(flashEnabled, hasFlash, activeCamera) {
        val cam = activeCamera ?: return@LaunchedEffect
        if (hasFlash) {
            cam.cameraControl.enableTorch(flashEnabled)
        } else if (flashEnabled) {
            onStatusMessage("Вспышка не поддерживается выбранной камерой.")
            onFlashChanged(false)
        }
    }

    // Гарантированное освобождение ресурсов CameraX при закрытии
    DisposableEffect(Unit) {
        onDispose {
            try {
                activeCamera?.cameraControl?.enableTorch(false)
            } catch (_: Exception) {
            }
            try {
                cameraProvider?.unbindAll()
            } catch (_: Exception) {
            }
            activeCamera = null
            imageCapture = null
            cameraProvider = null
        }
    }

    val takeSnapshot: () -> Unit = {
        val capture = imageCapture
        if (capture == null || !cameraReady) {
            cameraError = "Камера ещё инициализируется. Повторите попытку через секунду."
        } else {
            capture.takePicture(
                mainExecutor,
                object : ImageCapture.OnImageCapturedCallback() {
                    override fun onCaptureSuccess(image: ImageProxy) {
                        try {
                            val snap = imageProxyToSnapshot(image, mirror = useFrontCamera)
                            capturedSnapshot = snap
                            consentGiven = false
                            cameraError = ""
                            onSnapshotReadyForConsent()
                        } catch (e: Exception) {
                            cameraError = "Не удалось обработать снимок: ${e.message}"
                        } finally {
                            image.close()
                        }
                    }

                    override fun onError(exception: ImageCaptureException) {
                        cameraError = "Ошибка съёмки: ${exception.message ?: "неизвестно"}"
                        onStatusMessage(cameraError)
                    }
                }
            )
        }
    }

    // Обработка голосовой команды «Сделай фото» / «Что ты видишь?»
    LaunchedEffect(captureTrigger, cameraReady) {
        if (cameraReady && captureTrigger != lastHandledTrigger) {
            lastHandledTrigger = captureTrigger
            takeSnapshot()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(VisionBg)
            .padding(14.dp)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Верхняя панель индикаторов ULTRON Vision
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "MRX VISION",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp
                    )
                    Text(
                        text = if (cameraReady) "CAMERA ACTIVE" else "CONNECTING...",
                        color = if (cameraReady) Color(0xFFFECDD3) else Color(0xFFA1A1AA),
                        fontSize = 10.sp,
                        fontFamily = FontFamily.Monospace,
                        modifier = Modifier
                            .background(
                                if (cameraReady) Color(0x33E11D48) else Color(0x22FFFFFF),
                                RoundedCornerShape(6.dp)
                            )
                            .border(
                                1.dp,
                                if (cameraReady) VisionCrimson else Color(0x33FFFFFF),
                                RoundedCornerShape(6.dp)
                            )
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                    if (isAnalyzing) {
                        Text(
                            text = "VISION ANALYSIS",
                            color = Color(0xFFFDE68A),
                            fontSize = 10.sp,
                            fontFamily = FontFamily.Monospace,
                            modifier = Modifier
                                .background(Color(0x33F59E0B), RoundedCornerShape(6.dp))
                                .padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                }

                TextButton(
                    onClick = {
                        try {
                            activeCamera?.cameraControl?.enableTorch(false)
                            cameraProvider?.unbindAll()
                        } catch (_: Exception) {
                        }
                        onClose()
                    }
                ) {
                    Icon(Icons.Default.Close, contentDescription = "CLOSE CAMERA", tint = VisionCrimson, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("CLOSE CAMERA", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
            }

            // Область превью CameraX или готового снимка
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .background(Color.Black, RoundedCornerShape(16.dp))
                    .border(1.dp, VisionCrimson.copy(alpha = 0.5f), RoundedCornerShape(16.dp)),
                contentAlignment = Alignment.Center
            ) {
                val snap = capturedSnapshot
                if (snap == null) {
                    AndroidView(
                        factory = { previewView },
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Image(
                        bitmap = snap.bitmap.asImageBitmap(),
                        contentDescription = "Снимок CameraX",
                        modifier = Modifier.fillMaxSize()
                    )
                }

                if (cameraError.isNotBlank()) {
                    Text(
                        text = cameraError,
                        color = Color(0xFFFDE68A),
                        fontSize = 12.sp,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(12.dp)
                            .background(Color(0xDD111118), RoundedCornerShape(8.dp))
                            .padding(10.dp)
                    )
                }
            }

            Spacer(Modifier.height(10.dp))

            // Блок явного согласия перед отправкой снимка в ИИ
            val snap = capturedSnapshot
            if (snap != null) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(VisionPanel, RoundedCornerShape(12.dp))
                        .border(1.dp, VisionCrimson.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Снимок готов (${snap.width}×${snap.height} JPEG). Отправка в ИИ — только с вашего согласия.",
                        color = Color(0xFFFECDD3),
                        fontSize = 11.sp
                    )
                    OutlinedTextField(
                        value = questionText,
                        onValueChange = { questionText = it },
                        modifier = Modifier.fillMaxWidth(),
                        label = { Text("Вопрос к снимку", color = Color(0xFFA1A1AA)) },
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = VisionCrimson,
                            unfocusedBorderColor = Color(0x33FFFFFF),
                            focusedTextColor = Color.White,
                            unfocusedTextColor = Color.White
                        )
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            checked = consentGiven,
                            onCheckedChange = { consentGiven = it },
                            colors = CheckboxDefaults.colors(checkedColor = VisionCrimson)
                        )
                        Text(
                            text = "Согласен отправить снимок на анализ выбранному ИИ-провайдеру.",
                            color = Color(0xFFD4D4D8),
                            fontSize = 11.sp
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = { onAnalyzeConfirmed(snap.base64Jpeg, questionText.trim()) },
                            enabled = consentGiven && !isAnalyzing,
                            colors = ButtonDefaults.buttonColors(containerColor = VisionCrimson),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text(if (isAnalyzing) "АНАЛИЗ..." else "ОТПРАВИТЬ НА АНАЛИЗ", fontSize = 11.sp)
                        }
                        OutlinedButton(
                            onClick = {
                                capturedSnapshot = null
                                consentGiven = false
                            },
                            enabled = !isAnalyzing
                        ) {
                            Text("СБРОС", color = Color.White, fontSize = 11.sp)
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }

            if (analysisResult.isNotBlank()) {
                Text(
                    text = analysisResult,
                    color = Color(0xFFF4F4F5),
                    fontSize = 12.sp,
                    maxLines = 4,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(VisionPanel, RoundedCornerShape(10.dp))
                        .padding(10.dp)
                )
                Spacer(Modifier.height(8.dp))
            }

            // Нижняя панель кнопок управления CameraX
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedButton(
                    onClick = onToggleCameraFacing,
                    enabled = !isAnalyzing
                ) {
                    Icon(Icons.Default.Cameraswitch, contentDescription = "Переключить камеру", tint = Color.White, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (useFrontCamera) "ТЫЛ" else "ФРОНТ", color = Color.White, fontSize = 11.sp)
                }

                Button(
                    onClick = takeSnapshot,
                    enabled = cameraReady && !isAnalyzing,
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(containerColor = VisionCrimson),
                    modifier = Modifier.height(52.dp)
                ) {
                    Icon(Icons.Default.CameraAlt, contentDescription = "SNAPSHOT", tint = Color.White)
                    Spacer(Modifier.width(6.dp))
                    Text("SNAPSHOT", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                }

                OutlinedButton(
                    onClick = { onFlashChanged(!flashEnabled) },
                    enabled = cameraReady && !isAnalyzing
                ) {
                    Icon(
                        imageVector = if (flashEnabled) Icons.Default.FlashOn else Icons.Default.FlashOff,
                        contentDescription = "Вспышка",
                        tint = if (flashEnabled) Color(0xFFFDE68A) else Color(0xFFA1A1AA),
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        if (!hasFlash) "N/A" else if (flashEnabled) "ON" else "OFF",
                        color = Color.White,
                        fontSize = 11.sp
                    )
                }
            }
        }
    }
}

private fun imageProxyToSnapshot(image: ImageProxy, mirror: Boolean): CapturedCameraSnapshot {
    val buffer = image.planes[0].buffer
    val bytes = ByteArray(buffer.remaining())
    buffer.get(bytes)
    var bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        ?: throw IllegalStateException("Не удалось декодировать JPEG из CameraX")

    val matrix = Matrix().apply {
        postRotate(image.imageInfo.rotationDegrees.toFloat())
        if (mirror) postScale(-1f, 1f)
    }
    bitmap = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)

    val maxSide = 1280
    val scale = if (bitmap.width > maxSide) maxSide.toFloat() / bitmap.width else 1f
    if (scale < 1f) {
        bitmap = Bitmap.createScaledBitmap(
            bitmap,
            (bitmap.width * scale).toInt().coerceAtLeast(1),
            (bitmap.height * scale).toInt().coerceAtLeast(1),
            true
        )
    }

    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
    val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)

    return CapturedCameraSnapshot(
        bitmap = bitmap,
        base64Jpeg = b64,
        width = bitmap.width,
        height = bitmap.height
    )
}
