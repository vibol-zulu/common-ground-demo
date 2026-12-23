// The crowd follows the map zoom. The rotor stays with the listener.
export function sceneSound(button, notice, quick, slider, readout) {
  let volume = slider.valueAsNumber || 80;
  let context, master, crowd, cabin, suspendTimer;
  const tracks = new Map();

  // Start each loop independently. Retain successful loops on retry.
  function startTrack(name, destination, head, tail) {
    if (!tracks.has(name)) {
      const task = decode(name)
        .then(buffer => loop(buffer, destination, head, tail))
        .catch(error => { tracks.delete(name); throw error });
      tracks.set(name, task);
    }
    return tracks.get(name);
  }
  let enabled = false, count = 0, zoom = 1;

  async function decode(name) {
    const response = await fetch('./audio/' + name + '.m4a');
    if (!response.ok) throw Error('Recording unavailable');
    return context.decodeAudioData(await response.arrayBuffer());
  }

  function loop(buffer, destination, head = .1, tail = .1) {
    // Blend the tail into the opening, skipping codec padding at both ends.
    // Restart immediately after the head used in the equal-power blend.
    const rate = buffer.sampleRate, pad = Math.round(rate * head);
    const fade = rate * 2, end = buffer.length - Math.round(rate * tail);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const samples = buffer.getChannelData(ch);
      for (let i = 0; i < fade; i++) {
        const angle = Math.PI * .5 * i / (fade - 1);
        const tail = end - fade + i;
        samples[tail] = samples[tail] * Math.cos(angle) + samples[pad + i] * Math.sin(angle);
      }
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = (pad + fade) / rate;
    source.loopEnd = end / rate;
    source.connect(destination);
    source.start(0, source.loopStart);
  }

  function mixCrowd() {
    if (!crowd) return;
    // Approach full volume gradually while preserving the quieter early dates.
    const proximity = zoom / (zoom + 2.8);
    const fullness = Math.min(1, Math.sqrt(count / 180000));
    crowd.gain.setTargetAtTime(proximity * fullness, context.currentTime, .2);
  }

  function setCount(value) {
    count = value || 0;
    mixCrowd();
  }

  function setZoom(value) {
    if (value === zoom) return;
    zoom = value;
    mixCrowd();
  }

  function sync() {
    if (!context) return;
    clearTimeout(suspendTimer);
    const audible = enabled && !document.hidden;
    master.gain.setTargetAtTime(audible ? volume / 100 : 0, context.currentTime, audible ? .06 : .025);
    if (audible) return context.resume();
    if (document.hidden) return context.suspend();
    suspendTimer = setTimeout(() => context.suspend(), 180);
  }

  function updateControls() {
    const playing = enabled && context?.state === 'running';
    button.setAttribute('aria-pressed', String(playing));
    quick.setAttribute('aria-pressed', String(playing));
    slider.value = enabled ? volume : 0;
    readout.value = slider.value + '%';
    slider.setAttribute('aria-valuetext', readout.value);
    quick.title = playing ? 'Mute sound' : 'Unmute sound';
  }

  function failed() {
    enabled = false;
    updateControls();
    notice.textContent = 'Sound unavailable. Try again.';
    sync();
  }

  async function setEnabled(value) {
    enabled = value;
    updateControls();
    notice.textContent = '';
    try {
      if (!context) {
        context = new AudioContext();
        context.onstatechange = updateControls;
        master = context.createGain();
        master.gain.value = 0;
        master.connect(context.destination);
        crowd = context.createGain();
        crowd.gain.value = 0;
        crowd.connect(master);
        cabin = context.createGain();
        cabin.gain.value = .18;
        cabin.connect(master);
        setCount(count);
      }
      sync()?.catch(failed);
      updateControls();
      if (!enabled) return;
      button.setAttribute('aria-busy', 'true');
      // Skip the helicopter's approach and fade-out for steady cabin noise.
      const results = await Promise.allSettled([
        startTrack('helicopter', cabin, 1, 2),
        startTrack('protest', crowd)
      ]);
      button.removeAttribute('aria-busy');
      if (results.every(result => result.status === 'rejected')) return failed();
      if (results.some(result => result.status === 'rejected')) {
        notice.textContent = 'One recording couldn’t load. Toggle sound to retry.';
      }
    } catch { failed() }
  }
  // Browsers can suspend a new audio context until a trusted user gesture.
  function unlock(event) {
    if (!enabled || document.hidden || button.contains(event.target) || quick.contains(event.target)) return;
    if (context?.state === 'suspended' || context?.state === 'interrupted') {
      context.resume().catch(failed);
    }
  }
  slider.oninput = () => {
    const level = slider.valueAsNumber;
    if (level > 0) volume = level;
    if (enabled !== (level > 0)) return setEnabled(level > 0);
    updateControls();
    sync()?.catch(failed);
  };
  quick.onclick = button.onclick = () => setEnabled(!enabled || context?.state !== 'running');
  for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
    document.addEventListener(type, unlock, {capture: true, passive: true});
  }
  document.addEventListener('visibilitychange', () => {
    updateControls();
    sync()?.catch(failed);
  });
  setEnabled(true);
  return {setCount, setZoom};
}
