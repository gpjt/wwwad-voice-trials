// What the three trial pages share: the made-up sounds, the microphone, a level meter, and the report.
// Throwaway code for trials; nothing here is part of a site.
'use strict';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// --- the report: everything a page finds goes here, and one button copies it all ------------------------------
const reportLines = [];
function say(line) {
  reportLines.push(line);
  const log = $('log');
  if (log) { log.textContent += line + '\n'; log.scrollTop = log.scrollHeight; }
}
function stamp() { return new Date().toTimeString().slice(0, 8); }
function sayBrowser(title) {
  reportLines.length = 0;            // each run's results stand alone: the first version added them to the last run's
  if ($('log')) $('log').textContent = '';
  say('== ' + title + ', ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
  say('browser: ' + navigator.userAgent);
  say('has: AudioEncoder ' + ('AudioEncoder' in window) + ', AudioDecoder ' + ('AudioDecoder' in window) + ', AudioWorklet ' + ('AudioWorkletNode' in window) +
      ', RTCPeerConnection ' + ('RTCPeerConnection' in window) + ', audioSession ' + ('audioSession' in navigator));
}
async function copyReport(button) {
  const text = reportLines.join('\n') + '\n';
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; }
  catch (err) {
    // No clipboard here: select the text so that it can be copied by hand.
    const range = document.createRange(); range.selectNodeContents($('log'));
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    button.textContent = 'Selected: copy it by hand';
  }
  setTimeout(() => { button.textContent = 'Copy the results'; }, 2500);
}

// Keep the screen on while a trial runs: a phone that locks itself stops the page part-way. Says whether it could.
async function stayAwake() {
  try { await navigator.wakeLock.request('screen'); say('the screen is being kept on'); }
  catch (err) { say('the screen could not be kept on (' + (err && err.name) + '): keep it awake by hand'); }
}

// --- sound ---------------------------------------------------------------------------------------------------
// 48 kHz is what Opus works at. Asking for it saves resampling, and makes every device do the same thing.
function makeContext() {
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx;
  try { ctx = new AC({ sampleRate: 48000 }); } catch (err) { ctx = new AC(); }
  return ctx;
}
function describeContext(ctx) {
  const ms = (s) => (typeof s === 'number' ? Math.round(s * 1000) + ' ms' : 'not given');
  return 'context ' + ctx.state + ', ' + ctx.sampleRate + ' Hz, base latency ' + ms(ctx.baseLatency) + ', output latency ' + ms(ctx.outputLatency) +
    (navigator.audioSession ? ', audio session "' + navigator.audioSession.type + '" ' + (navigator.audioSession.state || '') : '');
}

// The same "random" numbers every time, so that the sound is a known one.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Something like speech, and not speech: a buzz at a voice's pitch, through two filters that move from vowel to vowel,
// in syllables with short gaps and now and then a longer one. Speech-like because echo cancellers and noise
// suppressors treat speech and steady noise differently. Returns { out, stop }: connect out to wherever it is to go.
function babble(ctx, seconds, level = 0.9) {
  const out = ctx.createGain(); out.gain.value = 0;
  const buzz = ctx.createOscillator(); buzz.type = 'sawtooth';
  const low = ctx.createBiquadFilter(), high = ctx.createBiquadFilter(), highGain = ctx.createGain(), sum = ctx.createGain();
  low.type = high.type = 'bandpass'; low.Q.value = 4; high.Q.value = 6; highGain.gain.value = 0.7; sum.gain.value = 2.1;      // 3 until 19 December 2026, which went over full scale at its peaks (1.38) and was clipped
  buzz.connect(low); buzz.connect(high); low.connect(sum); high.connect(highGain); highGain.connect(sum); sum.connect(out);
  const vowels = [[730, 1090], [270, 2290], [300, 870], [530, 1840], [570, 840], [440, 1020], [390, 1990]];
  const random = seeded(20261219);
  let t = ctx.currentTime + 0.05;
  const end = t + seconds;
  while (t < end) {
    const length = 0.14 + random() * 0.16, gap = random() < 0.18 ? 0.25 + random() * 0.3 : 0.03 + random() * 0.05;
    const vowel = vowels[Math.floor(random() * vowels.length)], pitch = 105 + random() * 60;
    buzz.frequency.setValueAtTime(pitch, t); buzz.frequency.linearRampToValueAtTime(pitch * (0.9 + random() * 0.25), t + length);
    low.frequency.setValueAtTime(vowel[0], t); high.frequency.setValueAtTime(vowel[1], t);
    out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(level, t + 0.03);
    out.gain.setValueAtTime(level, t + length - 0.04); out.gain.linearRampToValueAtTime(0, t + length);
    t += length + gap;
  }
  buzz.start(); buzz.stop(end + 0.2);
  return { out, stop() { try { buzz.stop(); } catch (err) { /* stopped already */ } out.disconnect(); } };
}

// A tune: a scale going up, over and over, each note clean at both ends. A note that is cut short, late or missing
// is easier to hear in this than in speech.
function tune(ctx, seconds, level = 0.5) {
  const out = ctx.createGain(); out.gain.value = 0;
  const note = ctx.createOscillator(); note.type = 'triangle';
  note.connect(out);
  const scale = [262, 294, 330, 349, 392, 440, 494, 523];
  let t = ctx.currentTime + 0.05, i = 0;
  const end = t + seconds;
  while (t < end) {
    note.frequency.setValueAtTime(scale[i % 8], t);
    out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(level, t + 0.015);
    out.gain.setValueAtTime(level, t + 0.15); out.gain.linearRampToValueAtTime(0, t + 0.18);
    t += (i % 8 === 7) ? 0.6 : 0.2; i++;
  }
  note.start(); note.stop(end + 0.2);
  return { out, stop() { try { note.stop(); } catch (err) { /* stopped already */ } out.disconnect(); } };
}

// A ping, to be heard from the next room: n short high notes. Comes back when the last has ended.
async function ping(ctx, n = 1) {
  for (let i = 0; i < n; i++) {
    const note = ctx.createOscillator(), loud = ctx.createGain(), t = ctx.currentTime;
    note.frequency.value = 1320; loud.gain.setValueAtTime(0, t); loud.gain.linearRampToValueAtTime(0.6, t + 0.01); loud.gain.setValueAtTime(0.6, t + 0.2); loud.gain.linearRampToValueAtTime(0, t + 0.25);
    note.connect(loud); loud.connect(ctx.destination); note.start(t); note.stop(t + 0.3);
    await sleep(400);
  }
}

// --- the microphone ------------------------------------------------------------------------------------------
// asked: { echoCancellation, noiseSuppression, autoGainControl }, each true or false. One channel.
async function openMicrophone(asked) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('this page has no way to ask for a microphone (is the address https?)');
  // A browser that neither allows nor refuses says nothing at all, and the page looks dead. Say so after a while.
  const waiting = setTimeout(() => say('  …no answer from the browser about the microphone after 8 s. Look for a question from the browser, on the page or in the address bar; ' +
    'then the site\'s own permission for the microphone, and the phone\'s permission for this browser.'), 8000);
  try { return await navigator.mediaDevices.getUserMedia({ audio: { ...asked, channelCount: 1 }, video: false }); }
  finally { clearTimeout(waiting); }
}
function closeMicrophone(stream) { if (stream) for (const track of stream.getTracks()) track.stop(); }
// What the browser says it gave, which is not always what was asked for.
function describeMicrophone(stream) {
  const track = stream.getAudioTracks()[0], got = track.getSettings ? track.getSettings() : {};
  const yn = (v) => (v === true ? 'on' : v === false ? 'off' : 'not said');
  return 'echo cancelling ' + yn(got.echoCancellation) + ', noise suppression ' + yn(got.noiseSuppression) + ', automatic gain ' + yn(got.autoGainControl) +
    ', ' + (got.sampleRate || '?') + ' Hz, "' + track.label + '"';
}

// How loud a sound is, in decibels below full scale (0 is as loud as can be; a quiet room is somewhere below -50).
// node: anything that makes sound in the context. It is listened to, and not passed on to the loudspeaker.
function meter(ctx, node) {
  const analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
  node.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return {
    now() { analyser.getFloatTimeDomainData(samples); let sum = 0; for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]; return 10 * Math.log10(sum / samples.length + 1e-12); },
    // The level over a stretch of time: the average of the power, as decibels.
    async over(seconds) {
      const readings = [], until = performance.now() + seconds * 1000;
      while (performance.now() < until) { readings.push(Math.pow(10, this.now() / 10)); await sleep(40); }
      return 10 * Math.log10(readings.reduce((a, b) => a + b, 0) / readings.length + 1e-12);
    },
    close() { try { node.disconnect(analyser); } catch (err) { /* gone already */ } },
  };
}
// Listen to two things at once for a while: what is being played (a meter on it) and what the microphone hands back.
// parts: how long each stretch is, in seconds. Returns the microphone's level over each stretch, and how closely its
// loudness followed the played sound's from moment to moment, from 0 (not at all: whatever it heard was not the
// sound) to 1 (exactly). The sound takes a while to get out of the loudspeaker and back, so the two are compared at
// every delay up to 0.6 s and the best is taken.
async function follow(microphone, played, parts) {
  const STEP = 20, mine = [], theirs = [], began = performance.now(), levels = [];
  let from = 0;
  for (const part of parts) {
    const until = performance.now() + part * 1000;
    while (performance.now() < until) { mine.push(Math.pow(10, microphone.now() / 20)); theirs.push(Math.pow(10, played.now() / 20)); await sleep(STEP); }
    const some = mine.slice(from); from = mine.length;
    levels.push(10 * Math.log10(some.reduce((a, b) => a + b * b, 0) / some.length + 1e-12));
  }
  const step = (performance.now() - began) / mine.length;      // timers run late: what a step really was
  let best = 0;
  for (let lag = 0; lag * step <= 600 && lag < mine.length - 20; lag++) {
    const n = mine.length - lag; let sa = 0, sb = 0;
    for (let i = 0; i < n; i++) { sa += theirs[i]; sb += mine[i + lag]; }
    const ma = sa / n, mb = sb / n; let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < n; i++) { const a = theirs[i] - ma, b = mine[i + lag] - mb; ab += a * b; aa += a * a; bb += b * b; }
    if (aa > 0 && bb > 0) best = Math.max(best, ab / Math.sqrt(aa * bb));
  }
  return { levels, follows: best };
}
const dB = (v) => (v <= -119 ? 'silent' : v.toFixed(1) + ' dB');
