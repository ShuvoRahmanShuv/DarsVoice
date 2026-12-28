package com.darsvoice.companion.service

import com.darsvoice.companion.model.DiagnosticEvent
import com.darsvoice.companion.model.ServiceUiState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object TranslationSessionRepository {
    private val _state = MutableStateFlow(ServiceUiState())
    val state: StateFlow<ServiceUiState> = _state.asStateFlow()

    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    fun update(transform: (ServiceUiState) -> ServiceUiState) {
        _state.update(transform)
    }

    fun log(tag: String, detail: String) {
        val ts = timeFmt.format(Date())
        _state.update { cur ->
            val next = (cur.events + DiagnosticEvent(ts, tag, detail)).takeLast(40)
            cur.copy(events = next)
        }
    }

    fun clearLogs() {
        _state.update { it.copy(events = emptyList()) }
    }
}
