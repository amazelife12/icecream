/* 共用口說模組：偵測學生唸完＋錄下聲音。錄音只存在這台裝置的瀏覽器，不會上傳。
   用法：點按鈕時先呼叫 Speaking.unlock()；輪到學生時呼叫
   const turn = Speaking.listen({isMuted, onState});
   await turn.done  → {reason:"silence"|"manual"|"cancel"|"nomic", url}
   turn.finish() 學生按「說完了」；turn.cancel() 停止 */
window.Speaking = (function () {
  const QUIET_MS = 1700;   // 開口後安靜多久算唸完（想等久一點就調大）
  const VOICE_MS = 250;    // 累積多少聲音才算有開口（避免咳嗽、碰撞聲）
  const MAX_MS = 20000;    // 開口後最長錄音時間
  let ctx = null;

  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state !== "running") ctx.resume().catch(() => {});
  }

  function listen({ isMuted = () => false, onState = () => {} } = {}) {
    let stream, source, rec, timer, ended = false, resolve;
    const chunks = [];
    let voice = 0, quiet = 0, spoken = 0, floor = null, started = false;
    const done = new Promise(r => (resolve = r));

    function end(reason) {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      const release = () => {
        if (source) source.disconnect();
        if (stream) stream.getTracks().forEach(t => t.stop());
      };
      const give = () => {
        release();
        const keep = reason !== "cancel" && reason !== "nomic" && chunks.length && (started || reason === "manual");
        resolve({ reason, url: keep ? URL.createObjectURL(new Blob(chunks, { type: rec.mimeType })) : null });
      };
      if (rec && rec.state !== "inactive") { rec.onstop = give; rec.stop(); } else give();
    }

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (e) { return end("nomic"); }
      if (ended) return stream.getTracks().forEach(t => t.stop());
      try {
        if (window.MediaRecorder) {
          rec = new MediaRecorder(stream);
          rec.ondataavailable = e => e.data.size && chunks.push(e.data);
          rec.start();
        }
        unlock();
        const an = ctx.createAnalyser();
        an.fftSize = 2048;
        source = ctx.createMediaStreamSource(stream);
        source.connect(an);
        const buf = new Uint8Array(an.fftSize);
        let last = performance.now();
        onState("waiting");
        timer = setInterval(() => {
          const now = performance.now(), dt = Math.min(now - last, 200);
          last = now;
          // 沒有在分析聲音，或正在播示範音時，不做判斷
          if (ctx.state !== "running") return onState("manual");
          if (isMuted()) { quiet = 0; return; }
          an.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += ((v - 128) / 128) ** 2;
          const rms = Math.sqrt(sum / buf.length);
          floor = floor === null || rms < floor ? rms : floor * 1.005; // 背景噪音
          const loud = rms > Math.min(Math.max(floor * 3, 0.025), 0.12);
          if (loud) { voice += dt; quiet = 0; } else { quiet += dt; if (!started && quiet > 500) voice = 0; }
          if (!started && voice >= VOICE_MS) { started = true; onState("speaking"); }
          if (started) {
            spoken += dt;
            if (quiet >= QUIET_MS || spoken >= MAX_MS) end("silence");
          }
        }, 50);
      } catch (e) { onState("manual"); } // 無法自動偵測時，仍可按按鈕
    })();

    return { done, finish: () => end("manual"), cancel: () => end("cancel") };
  }

  return { unlock, listen };
})();
