/**
 * DarsVoice — End-to-End Real Audio Pipeline Diagnostics.
 *
 * Records verifiable pipeline facts only (never fake animations):
 *   capture start, sample rate, suppressLocalAudioPlayback flag,
 *   input PCM frames, duration, peak RMS, silence warning, API/WS status,
 *   output bytes, returned audio duration, decoded sample count,
 *   post-gain destination output RMS, TTFA, playback start/end counts,
 *   AudioContext state, reconnects, and errors.
 */

const SILENCE_RMS_LIMIT = 0.004;
const SILENCE_WARN_FRAMES = 40; // ~4.0 seconds @ 100 ms/frame

export class PipelineDiagnostics {
  constructor({ onUpdate, onSilenceDetected, reportRemote } = {}) {
    this.onUpdate = onUpdate || (() => {});
    this.onSilenceDetected = onSilenceDetected || (() => {});
    this.reportRemote = reportRemote || null;
    this.reset();
  }

  reset() {
    this.state = {
      mode: 'idle',
      captureStartedAt: null,
      captureTrackLabel: 'None',
      captureSampleRate: 0,
      captureSuppressLocalAudio: null,
      inputFramesReceived: 0,
      inputDurationSec: 0,
      inputPeakRms: 0,
      inputLastRms: 0,
      silenceFramesStreak: 0,
      silenceWarningFired: false,
      apiAccepted: false,
      wsSetupCompleted: false,
      outputAudioChunks: 0,
      outputAudioBytes: 0,
      returnedAudioDurationSec: 0,
      decodedSampleCount: 0,
      outputDestinationLastRms: 0,
      outputDestinationPeakRms: 0,
      firstAudioTimestamp: null,
      firstAudioLatencyMs: null,
      audioContextState: 'uninitialized',
      playbackStartedCount: 0,
      playbackCompletedCount: 0,
      reconnectCount: 0,
      errorCount: 0,
      lastError: null,
    };
    this.events = [];
    this.onUpdate(this.getSnapshot());
  }

  log(type, detail = '', { remote = false, meta = null } = {}) {
    const ts = new Date().toISOString().slice(11, 23);
    this.events.push({ ts, type, detail });
    if (this.events.length > 60) this.events.shift();

    if (remote && typeof this.reportRemote === 'function') {
      this.reportRemote(type, detail, meta).catch(() => {});
    }
    this.onUpdate(this.getSnapshot());
  }

  markCaptureStarted({ mode, trackLabel, sampleRate, suppressLocalAudioPlayback = null }) {
    this.state.mode = mode;
    this.state.captureStartedAt = new Date().toISOString();
    this.state.captureTrackLabel = trackLabel || 'Audio Stream';
    this.state.captureSampleRate = sampleRate || 0;
    this.state.captureSuppressLocalAudio = suppressLocalAudioPlayback;
    this.state.silenceFramesStreak = 0;
    this.state.silenceWarningFired = false;
    this.log(
      'capture_started',
      `Mode=${mode} | Track="${this.state.captureTrackLabel}" | ${sampleRate} Hz${
        suppressLocalAudioPlayback !== null ? ` | suppressLocal=${suppressLocalAudioPlayback}` : ''
      }`,
      { remote: true }
    );
  }

  recordInputFrame(durationSec, rms) {
    this.state.inputFramesReceived += 1;
    this.state.inputDurationSec += durationSec;
    this.state.inputLastRms = rms;
    if (rms > this.state.inputPeakRms) this.state.inputPeakRms = rms;

    if (rms < SILENCE_RMS_LIMIT) {
      this.state.silenceFramesStreak += 1;
      if (!this.state.silenceWarningFired && this.state.silenceFramesStreak >= SILENCE_WARN_FRAMES) {
        this.state.silenceWarningFired = true;
        const msg =
          'Captured audio track has been silent for ~4 seconds (RMS < 0.004). Press Play on the YouTube lecture and verify the YouTube player volume is unmuted (100%).';
        this.log('silence_warning', msg, { remote: true });
        this.onSilenceDetected(msg);
      }
    } else {
      this.state.silenceFramesStreak = 0;
    }

    if (this.state.inputFramesReceived === 1) {
      this.log('first_input_frame', `First 16 kHz PCM frame received (RMS=${rms.toFixed(4)})`);
    } else if (this.state.inputFramesReceived % 20 === 0) {
      this.onUpdate(this.getSnapshot());
    }
  }

  markApiAccepted(detail = 'API session accepted') {
    this.state.apiAccepted = true;
    this.log('api_accepted', detail, { remote: true });
  }

  markWsSetupComplete(detail = 'WebSocket setupComplete received') {
    this.state.wsSetupCompleted = true;
    this.log('ws_setup_complete', detail, { remote: true });
  }

  recordOutputAudio(byteLength, firstAudioLatencyMs = null, samples = 0, durationSec = 0) {
    this.state.outputAudioChunks += 1;
    this.state.outputAudioBytes += Number(byteLength) || 0;
    this.state.decodedSampleCount += Number(samples) || 0;
    this.state.returnedAudioDurationSec += Number(durationSec) || 0;

    if (!this.state.firstAudioTimestamp) {
      this.state.firstAudioTimestamp = new Date().toISOString().slice(11, 23);
      if (firstAudioLatencyMs !== null) {
        this.state.firstAudioLatencyMs = firstAudioLatencyMs;
      }
      this.log(
        'first_output_audio',
        `First real translated audio chunk received (${byteLength} B${
          samples ? `, ${samples} samples` : ''
        }${firstAudioLatencyMs !== null ? `, TTFA=${firstAudioLatencyMs} ms` : ''})`,
        { remote: true }
      );
      return;
    }
    if (this.state.outputAudioChunks % 15 === 0) {
      this.onUpdate(this.getSnapshot());
    }
  }

  recordDestinationRms(rms) {
    const val = Number(rms) || 0;
    this.state.outputDestinationLastRms = val;
    if (val > this.state.outputDestinationPeakRms) {
      this.state.outputDestinationPeakRms = val;
    }
  }

  markAudioContextState(ctxState) {
    if (this.state.audioContextState !== ctxState) {
      this.state.audioContextState = ctxState;
      this.log('audio_context', `AudioContext state -> ${ctxState}`);
    }
  }

  markPlaybackStarted(detail = 'Audible translated speech started') {
    this.state.playbackStartedCount += 1;
    if (this.state.playbackStartedCount === 1 || this.state.playbackStartedCount % 5 === 0) {
      this.log('playback_started', detail, { remote: this.state.playbackStartedCount === 1 });
    } else {
      this.onUpdate(this.getSnapshot());
    }
  }

  markPlaybackCompleted(detail = 'Translated audio playback queue completed') {
    this.state.playbackCompletedCount += 1;
    this.log('playback_completed', detail);
  }

  markReconnect(detail = 'Session reconnecting') {
    this.state.reconnectCount += 1;
    this.log('reconnect', detail, { remote: true });
  }

  markError(message) {
    this.state.errorCount += 1;
    this.state.lastError = message;
    this.log('error', message, { remote: true });
  }

  getSnapshot() {
    return {
      ...this.state,
      inputDurationSec: Number(this.state.inputDurationSec.toFixed(1)),
      inputPeakRms: Number(this.state.inputPeakRms.toFixed(4)),
      inputLastRms: Number(this.state.inputLastRms.toFixed(4)),
      returnedAudioDurationSec: Number(this.state.returnedAudioDurationSec.toFixed(1)),
      outputDestinationLastRms: Number(this.state.outputDestinationLastRms.toFixed(4)),
      outputDestinationPeakRms: Number(this.state.outputDestinationPeakRms.toFixed(4)),
      events: this.events.slice(-24),
    };
  }
}
