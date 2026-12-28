package com.mrx.ultrax.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.util.concurrent.TimeUnit

data class StreamEvent(
    val type: String,
    val text: String = "",
    val provider: String = "",
    val model: String = ""
)

class AiFailoverClient(
    private val baseUrl: String
) {
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS)
        .build()

    fun streamChat(
        message: String,
        history: List<Pair<String, String>>,
        preferredProvider: String = "gemini",
        fallbackOrder: List<String> = listOf("gemini", "groq", "openrouter"),
        personaPrompt: String = "",
        imageBase64: String? = null,
        imageMimeType: String = "image/jpeg"
    ): Flow<StreamEvent> = flow {
        val historyJson = JSONArray().apply {
            history.takeLast(20).forEach { (role, content) ->
                put(JSONObject().apply {
                    put("role", role)
                    put("content", content)
                })
            }
        }
        val payload = JSONObject().apply {
            put("message", message)
            put("history", historyJson)
            put("preferredProvider", preferredProvider)
            put("fallbackOrder", JSONArray(fallbackOrder))
            put("autoFallback", true)
            put("personaPrompt", personaPrompt)
            if (!imageBase64.isNullOrBlank()) {
                put("image", JSONObject().apply {
                    put("mimeType", imageMimeType)
                    put("dataBase64", imageBase64)
                    put("name", "mrx_vision_snapshot.jpg")
                })
            }
        }

        val request = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/chat/stream")
            .header("Accept", "text/event-stream")
            .post(payload.toString().toRequestBody("application/json".toMediaType()))
            .build()

        httpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                emit(StreamEvent("error", text = "HTTP ${response.code}: ошибка связи с backend MRX"))
                return@flow
            }
            val body = response.body ?: return@flow
            BufferedReader(InputStreamReader(body.byteStream(), Charsets.UTF_8)).use { reader ->
                var eventType = "message"
                while (true) {
                    val line = reader.readLine() ?: break
                    when {
                        line.startsWith("event:") -> eventType = line.removePrefix("event:").trim()
                        line.startsWith("data:") -> {
                            val raw = line.removePrefix("data:").trim()
                            if (raw.isEmpty()) continue
                            val json = JSONObject(raw)
                            when (eventType) {
                                "delta" -> emit(StreamEvent("delta", text = json.optString("text")))
                                "meta" -> emit(
                                    StreamEvent(
                                        "meta",
                                        provider = json.optString("providerName"),
                                        model = json.optString("model")
                                    )
                                )
                                "fallback" -> emit(StreamEvent("fallback", text = json.optString("reason")))
                                "error" -> emit(StreamEvent("error", text = json.optString("message")))
                                "done" -> emit(
                                    StreamEvent(
                                        "done",
                                        provider = json.optString("provider"),
                                        model = json.optString("model")
                                    )
                                )
                            }
                        }
                    }
                }
            }
        }
    }.flowOn(Dispatchers.IO)
}
