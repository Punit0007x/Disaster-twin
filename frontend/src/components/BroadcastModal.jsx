import { useState, useEffect } from 'react';
import { Volume2, VolumeX, Globe, BellRing, Copy, Check, X, ShieldAlert } from 'lucide-react';

export function BroadcastModal({ broadcast, isLoading = false, onClose }) {
  const [selectedLang, setSelectedLang] = useState('en');
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isLoading || !broadcast) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-sm w-full text-center space-y-3 shadow-2xl">
          {isLoading ? (
            <>
              <div className="w-8 h-8 border-2 border-rose-500 border-t-transparent rounded-full animate-spin mx-auto" />
              <div className="text-sm font-semibold text-white">Generating Multilingual Alert…</div>
              <div className="text-xs text-slate-400">Translating advisory into English, Hindi, Tamil & Bengali.</div>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-rose-300">Alert Unavailable</div>
              <div className="text-xs text-slate-400">Run a simulation or select a zone first, then try again.</div>
              <button onClick={onClose} className="btn-secondary mt-2">Close</button>
            </>
          )}
        </div>
      </div>
    );
  }

  const languages = [
    { code: 'en', label: 'English', headline: broadcast.headline_en, body: broadcast.body_en, script: broadcast.audio_script_en, voiceLang: 'en-US' },
    { code: 'hi', label: 'हिन्दी (Hindi)', headline: broadcast.headline_hi, body: broadcast.body_hi, script: broadcast.audio_script_hi, voiceLang: 'hi-IN' },
    { code: 'ta', label: 'தமிழ் (Tamil)', headline: broadcast.headline_ta, body: broadcast.body_ta, script: broadcast.body_ta, voiceLang: 'ta-IN' },
    { code: 'bn', label: 'বাংলা (Bengali)', headline: broadcast.headline_bn, body: broadcast.body_bn, script: broadcast.body_bn, voiceLang: 'bn-IN' },
  ];

  const current = languages.find((l) => l.code === selectedLang) || languages[0];

  // Play audio broadcast with Web Speech API and Emergency Tone
  const playSirenAndVoice = () => {
    if (isPlayingAudio) {
      window.speechSynthesis?.cancel();
      setIsPlayingAudio(false);
      return;
    }

    try {
      // 1. Play high-low siren pulse using Web Audio API
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.value = 0.15;

      const now = ctx.currentTime;
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.3);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.6);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.9);
      osc.frequency.exponentialRampToValueAtTime(880, now + 1.2);
      osc.start(now);
      osc.stop(now + 1.4);

      // 2. Play speech announcement
      if ('speechSynthesis' in window) {
        setIsPlayingAudio(true);
        setTimeout(() => {
          const utterance = new SpeechSynthesisUtterance(current.script || current.body);
          utterance.lang = current.voiceLang;
          utterance.rate = 0.95;
          utterance.pitch = 1.05;
          utterance.onend = () => setIsPlayingAudio(false);
          utterance.onerror = () => setIsPlayingAudio(false);
          window.speechSynthesis.speak(utterance);
        }, 1400);
      }
    } catch (e) {
      console.warn('Audio synthesis error:', e);
      setIsPlayingAudio(false);
    }
  };

  const copyText = () => {
    navigator.clipboard.writeText(`${current.headline}\n\n${current.body}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const isRed = broadcast.alert_level?.includes('Red');
  const isOrange = broadcast.alert_level?.includes('Orange');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div
          className={`px-6 py-4 flex items-center justify-between border-b ${
            isRed
              ? 'bg-rose-950/60 border-rose-800/80 text-rose-200'
              : isOrange
              ? 'bg-amber-950/60 border-amber-800/80 text-amber-200'
              : 'bg-emerald-950/60 border-emerald-800/80 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-slate-900/60 border border-white/10 animate-pulse">
              <ShieldAlert className="w-5 h-5 text-current" />
            </div>
            <div>
              <div className="text-[11px] font-bold tracking-wider uppercase opacity-80">
                AapdaTwin Public Alert System
              </div>
              <h2 className="text-base font-extrabold text-white">{broadcast.alert_level}</h2>
            </div>
          </div>

          <button
            onClick={() => {
              window.speechSynthesis?.cancel();
              onClose();
            }}
            className="p-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Language Tabs */}
        <div className="flex items-center gap-1 px-6 pt-3 pb-1 border-b border-slate-800 bg-slate-950/40">
          <Globe className="w-4 h-4 text-cyan-400 mr-1" />
          {languages.map((l) => (
            <button
              key={l.code}
              onClick={() => {
                setSelectedLang(l.code);
                if (isPlayingAudio) {
                  window.speechSynthesis?.cancel();
                  setIsPlayingAudio(false);
                }
              }}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${
                selectedLang === l.code
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>

        {/* Body Content */}
        <div className="p-6 overflow-y-auto space-y-4">
          <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-400 mb-1 flex items-center justify-between">
              <span>BROADCAST HEADLINE</span>
              <button
                onClick={copyText}
                className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <h3 className="text-sm font-bold text-white leading-relaxed">{current.headline}</h3>
          </div>

          <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-4">
            <div className="text-xs font-semibold text-slate-400 mb-1">EMERGENCY DIRECTIVE & SITUATION REPORT</div>
            <p className="text-xs text-slate-200 leading-relaxed font-sans">{current.body}</p>
          </div>

          <div className="bg-blue-950/30 border border-blue-800/40 rounded-xl p-3.5 flex items-start gap-3">
            <BellRing className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <div className="text-xs text-blue-200">
              <span className="font-bold">Recommended Citizen Action: </span>
              <span>{broadcast.recommended_action}</span>
            </div>
          </div>
        </div>

        {/* Footer with Audio Announcement Controller */}
        <div className="px-6 py-4 bg-slate-950/80 border-t border-slate-800 flex items-center justify-between">
          <div className="text-[11px] text-slate-400">
            Audio broadcast available in English & Hindi speech.
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={playSirenAndVoice}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition shadow-lg ${
                isPlayingAudio
                  ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse'
                  : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white'
              }`}
            >
              {isPlayingAudio ? (
                <>
                  <VolumeX className="w-4 h-4" />
                  <span>Stop Siren & Voice</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4" />
                  <span>Play Siren & Voice Announcement</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
