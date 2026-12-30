/**
 * EvalBee Web - Camera Manager
 * Handles leak-safe timeouts, race-free start/stop, Android rear-camera cooldown,
 * multi-lens fallback (including black-frame auto switch), mobile Chrome/Safari
 * video decoding, track lifecycle events, and lazy ImageCapture fallback.
 */
(function (global) {
  'use strict';

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function withTimeout(promise, ms, label) {
    let timedOut = false;
    let timer = null;
    const guarded = Promise.resolve(promise).then(
      (val) => val,
      (err) => {
        if (timedOut) return undefined;
        throw err;
      }
    );
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`${label} zaman aşımına uğradı (${ms}ms)`));
      }, ms);
    });
    return Promise.race([guarded, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  // Zaman aşımına uğrasa bile geç dönen kamera akışını hemen kapatır (kilidi önler).
  function getUserMediaWithTimeout(constraints, ms, label) {
    let timedOut = false;
    let timer = null;
    const mediaPromise = navigator.mediaDevices.getUserMedia(constraints).then(
      (stream) => {
        if (timedOut) {
          try {
            stream.getTracks().forEach((t) => t.stop());
          } catch (_) {}
          return null;
        }
        return stream;
      },
      (err) => {
        if (timedOut) return null;
        throw err;
      }
    );
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`${label} zaman aşımına uğradı (${ms}ms)`));
      }, ms);
    });
    return Promise.race([mediaPromise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  class CameraManager {
    constructor() {
      this.stream = null;
      this.videoEl = null;
      this.imageCapture = null;
      this.isRunning = false;
      this.onLog = () => {};
      this.onDeviceChanged = null;
      this.onError = null;

      this._startSeq = 0;
      this._blackFrameTimer = null;
      this._trackCleanup = null;
      this._lastStopAt = 0;
      this._activeModeDeviceId = '';
      this._triedBlackDeviceIds = new Set();
      this._blackFrameSwitches = 0;
    }

    log(msg) {
      const ts = new Date().toLocaleTimeString('tr-TR');
      this.onLog(`[${ts}] ${msg}`);
    }

    async listDevices() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices.filter((d) => d.kind === 'videoinput');
      } catch (err) {
        this.log(`Cihaz listeleme hatası: ${err.message}`);
        return [];
      }
    }

    async _getBackCameras(excludeIds) {
      const cams = await this.listDevices();
      const filtered = cams.filter((c) => {
        if (!c.deviceId || (excludeIds && excludeIds.has(c.deviceId))) return false;
        const label = c.label || '';
        const looksBack = /back|rear|environment|arka/i.test(label);
        const looksFront = /front|user|selfie|ön/i.test(label);
        return looksBack && !looksFront;
      });

      // Ana arka kamerayı öncele; makro/derinlik/IR/tele gibi yardımcı lensleri sona at.
      const scoreCam = (cam) => {
        const label = (cam.label || '').toLowerCase();
        let score = 0;
        if (/depth|tof|ir\b|infrared|mono|bokeh|lidar/.test(label)) score += 100;
        if (/macro/.test(label)) score += 60;
        if (/ultra|wide|0\.5x|0\.6x/.test(label)) score += 30;
        if (/tele|zoom|2x|3x|5x|10x/.test(label)) score += 25;
        if (/camera2?\s*0\b|main|primary|standard|1x/.test(label)) score -= 20;
        return score;
      };

      return filtered.sort((a, b) => scoreCam(a) - scoreCam(b));
    }

    _bindTrackEvents(track) {
      if (!track || typeof track.addEventListener !== 'function') return;
      const onEnded = () => {
        if (this.isRunning) {
          this.log('UYARI: Kamera akışı sistem veya tarayıcı tarafından sonlandırıldı.');
        }
      };
      const onMute = () => {
        if (this.isRunning) {
          this.log('UYARI: Kamera akışı geçici olarak durakladı (mute).');
        }
      };
      const onUnmute = () => {
        if (this.isRunning) {
          this.log('Kamera akışı yeniden devam ediyor (unmute).');
        }
      };
      track.addEventListener('ended', onEnded);
      track.addEventListener('mute', onMute);
      track.addEventListener('unmute', onUnmute);
      this._trackCleanup = () => {
        track.removeEventListener('ended', onEnded);
        track.removeEventListener('mute', onMute);
        track.removeEventListener('unmute', onUnmute);
      };
    }

    _cleanupStream() {
      this.isRunning = false;
      this.imageCapture = null;

      if (this._blackFrameTimer) {
        clearTimeout(this._blackFrameTimer);
        this._blackFrameTimer = null;
      }
      if (this._trackCleanup) {
        try {
          this._trackCleanup();
        } catch (_) {}
        this._trackCleanup = null;
      }
      if (this.stream) {
        try {
          this.stream.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch (_) {}
          });
        } catch (_) {}
        this.stream = null;
        this._lastStopAt = Date.now();
      }
      if (this.videoEl) {
        try {
          this.videoEl.pause();
          this.videoEl.srcObject = null;
          this.videoEl.removeAttribute('src');
          // Not: srcObject kullanırken load() çağrısı mobil tarayıcılarda siyah ekrana yol açabilir.
        } catch (_) {}
      }
    }

    async _releaseAndWait(waitMs = 500) {
      const wasRunning = this.isRunning || Boolean(this.stream);
      this._cleanupStream();
      if (wasRunning) {
        this.log('Kamera akışı temizlendi.');
      }
      if (this._lastStopAt > 0 && waitMs > 0) {
        const elapsed = Date.now() - this._lastStopAt;
        const remaining = wasRunning ? waitMs : Math.max(0, waitMs - elapsed);
        if (remaining > 0) {
          await delay(remaining);
        }
      }
    }

    async stopAsync(waitMs = 500) {
      this._startSeq++;
      await this._releaseAndWait(waitMs);
    }

    stop() {
      this._startSeq++;
      this._cleanupStream();
      this.log('Kamera durduruldu.');
    }

    _prepareVideoElement(videoEl) {
      videoEl.style.display = 'block';
      videoEl.style.visibility = 'visible';
      videoEl.style.opacity = '1';
      videoEl.playsInline = true;
      videoEl.defaultMuted = true;
      videoEl.muted = true;
      videoEl.autoplay = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('webkit-playsinline', '');
      videoEl.setAttribute('muted', '');
      videoEl.setAttribute('autoplay', '');
    }

    async _waitForFirstFrame(videoEl, timeoutMs = 5500) {
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        return;
      }
      await new Promise((resolve, reject) => {
        let done = false;
        let timer = null;
        let pollTimer = null;

        const cleanup = () => {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          videoEl.removeEventListener('loadeddata', check);
          videoEl.removeEventListener('canplay', check);
          videoEl.removeEventListener('loadedmetadata', check);
          videoEl.removeEventListener('playing', check);
          videoEl.removeEventListener('timeupdate', check);
          videoEl.removeEventListener('resize', check);
          videoEl.removeEventListener('error', onErr);
        };

        const finish = (err) => {
          if (done) return;
          done = true;
          cleanup();
          if (err) reject(err);
          else resolve();
        };

        const check = () => {
          if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0 && videoEl.readyState >= 2) {
            finish();
          }
        };

        const onErr = () => finish(new Error('Video akışı çözümlenemedi.'));

        timer = setTimeout(() => {
          finish(new Error(`İlk video karesi zaman aşımına uğradı (${timeoutMs}ms)`));
        }, timeoutMs);

        pollTimer = setInterval(check, 50);

        videoEl.addEventListener('loadeddata', check);
        videoEl.addEventListener('canplay', check);
        videoEl.addEventListener('loadedmetadata', check);
        videoEl.addEventListener('playing', check);
        videoEl.addEventListener('timeupdate', check);
        videoEl.addEventListener('resize', check);
        videoEl.addEventListener('error', onErr);
        check();
      });
    }

    _buildInitialCandidates(deviceId) {
      if (deviceId) {
        return [
          {
            label: 'Seçili cihaz (HD 1280)',
            deviceId,
            timeoutMs: 6000,
            constraints: {
              audio: false,
              video: {
                deviceId: { exact: deviceId },
                width: { ideal: 1280 },
                height: { ideal: 960 }
              }
            }
          },
          {
            label: 'Seçili cihaz (sade)',
            deviceId,
            timeoutMs: 5000,
            constraints: { audio: false, video: { deviceId: { exact: deviceId } } }
          }
        ];
      }

      return [
        {
          label: 'Arka kamera (HD environment)',
          timeoutMs: 6000,
          constraints: {
            audio: false,
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 960 }
            }
          }
        },
        {
          label: 'Arka kamera (sade environment)',
          timeoutMs: 5000,
          constraints: { audio: false, video: { facingMode: { ideal: 'environment' } } }
        }
      ];
    }

    async _openCandidate(videoEl, candidate, mySeq) {
      this.log(`Deneniyor: ${candidate.label}...`);
      const stream = await getUserMediaWithTimeout(
        candidate.constraints,
        candidate.timeoutMs,
        candidate.label
      );
      if (!stream) {
        throw new Error(`${candidate.label} akış döndürmedi.`);
      }

      if (mySeq !== this._startSeq) {
        try {
          stream.getTracks().forEach((t) => t.stop());
        } catch (_) {}
        return { aborted: true };
      }

      const track = stream.getVideoTracks()[0];
      const trackDeviceId = track && typeof track.getSettings === 'function'
        ? track.getSettings().deviceId
        : undefined;

      this.stream = stream;
      videoEl.srcObject = stream;

      try {
        await withTimeout(videoEl.play(), 3000, 'video.play()');
        if (mySeq !== this._startSeq) return { aborted: true };

        await this._waitForFirstFrame(videoEl, 3500);
        if (mySeq !== this._startSeq) return { aborted: true };

        if (!track || track.readyState === 'ended') {
          throw new Error('Kamera akışı başlangıçta sonlandı.');
        }

        // Sürekli otomatik odaklama (autofocus) destekleniyorsa etkinleştir (çözünürlüğü değiştirmeden netlik sağlar).
        if (typeof track.getCapabilities === 'function' && typeof track.applyConstraints === 'function') {
          try {
            const caps = track.getCapabilities();
            if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
              await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
            }
          } catch (_) {}
        }

        if (videoEl.paused) {
          try {
            await withTimeout(videoEl.play(), 2000, 'video.play() retry');
          } catch (_) {}
        }

        if (mySeq !== this._startSeq) return { aborted: true };
        return { aborted: false, stream, track };
      } catch (err) {
        err.failedDeviceId = trackDeviceId || candidate.deviceId;
        throw err;
      }
    }

    async _runStart(videoEl, deviceId, mySeq, isAutoFallback = false) {
      await this._releaseAndWait(250);
      if (mySeq !== this._startSeq) return null;

      this.videoEl = videoEl;
      this._prepareVideoElement(videoEl);

      const queue = this._buildInitialCandidates(deviceId);
      const triedDeviceIds = new Set(this._triedBlackDeviceIds);
      const queuedDeviceIds = new Set(deviceId ? [deviceId] : []);
      let backCamsChecked = Boolean(deviceId);
      let finalFallbackAdded = Boolean(deviceId);
      let lastErr = null;

      for (let i = 0; i < queue.length; i++) {
        if (mySeq !== this._startSeq) return null;
        const candidate = queue[i];

        try {
          const result = await this._openCandidate(videoEl, candidate, mySeq);
          if (result.aborted) return null;

          const { track } = result;
          this.isRunning = true;
          this._bindTrackEvents(track);

          const settings = track.getSettings ? track.getSettings() : {};
          if (!this._activeModeDeviceId && settings.deviceId) {
            this._triedBlackDeviceIds.add(settings.deviceId);
          }

          this.log(
            `Kamera aktif: ${track.label || 'Bilinmeyen'} | Video: ${videoEl.videoWidth}x${videoEl.videoHeight} | Track: ${settings.width || '?'}x${settings.height || '?'}`
          );

          if (isAutoFallback && typeof this.onDeviceChanged === 'function') {
            try {
              this.onDeviceChanged(settings);
            } catch (_) {}
          }

          const allowAutoFallback = !this._activeModeDeviceId;
          this._blackFrameTimer = setTimeout(() => {
            this._blackFrameTimer = null;
            this.checkBlackFrame({ allowAutoFallback, seq: mySeq });
          }, 1300);

          return settings;
        } catch (err) {
          lastErr = err;
          if (mySeq === this._startSeq) {
            this._cleanupStream();
          } else {
            return null;
          }

          if (err.failedDeviceId) {
            triedDeviceIds.add(err.failedDeviceId);
          }

          this.log(`Başarısız (${candidate.label}): ${err.name || 'Error'} - ${err.message}`);

          if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            throw new Error('Kamera izni reddedildi. Lütfen tarayıcı ayarlarından kamera izni verin.');
          }
          if (err.name === 'SecurityError') {
            throw new Error('Kamera güvenlik politikası nedeniyle engellendi (HTTPS/localhost kontrol edin).');
          }

          // İlk hatadan sonra (izin alındıysa etiketler görünür olur) diğer arka lensleri sıraya ekle.
          if (!backCamsChecked && !deviceId) {
            backCamsChecked = true;
            const exclude = new Set([...triedDeviceIds, ...queuedDeviceIds]);
            const backCams = (await this._getBackCameras(exclude)).slice(0, 4);
for (const cam of backCams) {
              queuedDeviceIds.add(cam.deviceId);
              queue.push({
                label: `Arka lens (HD): ${cam.label || cam.deviceId.slice(0, 6)}`,
                deviceId: cam.deviceId,
                timeoutMs: 8000,
                constraints: {
                  audio: false,
                  video: {
                    deviceId: { exact: cam.deviceId },
                    width: { ideal: 1280 },
                    height: { ideal: 960 }
                  }
                }
              });
              queue.push({
                label: `Arka lens: ${cam.label || cam.deviceId.slice(0, 6)}`,
                deviceId: cam.deviceId,
                timeoutMs: 8000,
                constraints: { audio: false, video: { deviceId: { exact: cam.deviceId } } }
              });
            }
}
          // Hiçbir arka kamera çalışmazsa son çare olarak varsayılan kamerayı dene.
          if (i === queue.length - 1 && !finalFallbackAdded && !deviceId) {
            finalFallbackAdded = true;
            queue.push({
              label: 'Varsayılan kamera (video: true)',
              timeoutMs: 8000,
              constraints: { audio: false, video: true }
            });
          }

          if (i < queue.length - 1 && mySeq === this._startSeq) {
            await delay(250);
          }
        }
      }

      if (lastErr?.name === 'NotFoundError' || lastErr?.name === 'DevicesNotFoundError') {
        throw new Error('Cihazda kullanılabilir kamera bulunamadı.');
      }
      if (lastErr?.name === 'NotReadableError' || lastErr?.name === 'TrackStartError') {
        throw new Error('Kamera başka bir uygulama tarafından kullanılıyor veya kilitli.');
      }
      throw new Error(lastErr?.message || 'Kamera açılamadı.');
    }

    async start(videoEl, deviceId = '') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const msg = 'Tarayıcı kamera API (getUserMedia) desteklemiyor veya HTTPS/localhost dışında çalışıyor.';
        this.log(`HATA: ${msg}`);
        throw new Error(msg);
      }

      const mySeq = ++this._startSeq;
      this._activeModeDeviceId = deviceId || '';
      this._triedBlackDeviceIds = new Set();
      this._blackFrameSwitches = 0;

      try {
        return await this._runStart(videoEl, deviceId, mySeq, false);
      } catch (err) {
        if (mySeq === this._startSeq) {
          this._cleanupStream();
          this.log(`Kamera başlatma hatası: ${err.message}`);
        }
        throw err;
      }
    }

    async grabFallbackFrame() {
      if (!this.isRunning || !this.stream) return null;
      const track = this.stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live' || typeof global.ImageCapture !== 'function') {
        return null;
      }
      if (!this.imageCapture) {
        try {
          this.imageCapture = new global.ImageCapture(track);
        } catch (err) {
          this.log(`ImageCapture başlatılamadı: ${err.message}`);
          return null;
        }
      }
      try {
        return await withTimeout(this.imageCapture.grabFrame(), 2000, 'ImageCapture.grabFrame');
      } catch (err) {
        this.log(`ImageCapture yedeği başarısız: ${err.message}`);
        return null;
      }
    }

async _tryBlackFrameFallback(mySeq) {
      if (mySeq !== this._startSeq) return false;
      const nextCams = this._blackFrameSwitches >= 3
        ? []
        : await this._getBackCameras(this._triedBlackDeviceIds);
      if (mySeq !== this._startSeq) return false;

      if (!nextCams.length) {
        if (typeof this.onError === 'function') {
          try {
            this.onError(new Error('Arka kamera siyah görüntü veriyor ve denenecek başka arka lens bulunamadı.'));
          } catch (_) {}
        }
        return false;
      }

      for (const nextCam of nextCams) {
        if (mySeq !== this._startSeq || this._blackFrameSwitches >= 3) return false;
        this._triedBlackDeviceIds.add(nextCam.deviceId);
        this._blackFrameSwitches++;
        this.log(`Siyah görüntü algılandı, diğer arka lens deneniyor: ${nextCam.label || nextCam.deviceId.slice(0, 6)}`);

        try {
          await this._runStart(this.videoEl, nextCam.deviceId, mySeq, true);
          return true;
        } catch (err) {
          if (mySeq === this._startSeq) {
            this.log(`Alternatif arka lens açılamadı: ${err.message}`);
          }
        }
      }

      if (mySeq === this._startSeq && typeof this.onError === 'function') {
        try {
          this.onError(new Error('Arka kamera siyah görüntü veriyor ve alternatif lens açılamadı. Lütfen kamera seçiciden başka bir kamera deneyin.'));
        } catch (_) {}
      }
      return false;
    }

    _sampleAverageLuma() {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(this.videoEl, 0, 0, 64, 64);
      const data = ctx.getImageData(0, 0, 64, 64).data;
      let totalLuma = 0;
      for (let i = 0; i < data.length; i += 4) {
        totalLuma += data[i] + data[i + 1] + data[i + 2];
      }
      return totalLuma / (64 * 64 * 3);
    }

    checkBlackFrame(options = {}) {
      const { allowAutoFallback = false, seq = this._startSeq, retryCount = 0 } = options;
      if (!this.isRunning || !this.videoEl || seq !== this._startSeq) return;

      if (this.videoEl.paused) {
        this.videoEl.play().catch(() => {});
      }

      const w = this.videoEl.videoWidth;
      const h = this.videoEl.videoHeight;
      if (!w || !h || this.videoEl.readyState < 2) {
        if (retryCount < 1) {
          this._blackFrameTimer = setTimeout(() => {
            this._blackFrameTimer = null;
            this.checkBlackFrame({ allowAutoFallback, seq, retryCount: retryCount + 1 });
          }, 1000);
          return;
        }
        this.log('UYARI: Video boyutu 0x0 veya hazır değil (siyah ekran riski).');
        if (allowAutoFallback && !this._activeModeDeviceId && this._blackFrameSwitches < 3) {
          this._tryBlackFrameFallback(seq);
        }
        return;
      }

      try {
        const avgLuma = this._sampleAverageLuma();
        if (avgLuma === null) return;

        if (avgLuma < 3) {
          // Bazı Android arka kameralarda pozlama 1.5-2 saniyede oturur; ilk seferde hemen kesme.
          if (retryCount < 1) {
            this._blackFrameTimer = setTimeout(() => {
              this._blackFrameTimer = null;
              this.checkBlackFrame({ allowAutoFallback, seq, retryCount: retryCount + 1 });
            }, 1000);
            return;
          }

          if (allowAutoFallback && !this._activeModeDeviceId && this._blackFrameSwitches < 3) {
            this._tryBlackFrameFallback(seq).then((switched) => {
              if (!switched && seq === this._startSeq) {
                this.log('UYARI: Kamera görüntüsü tamamen siyah! Lens kapağını veya kamera seçiciden başka bir lensi deneyin.');
              }
            });
          } else {
            this.log('UYARI: Kamera görüntüsü tamamen siyah! Lens kapağını veya kamera seçiciden başka bir lensi deneyin.');
          }
        } else {
          this.log(`Görüntü akışı doğrulandı (Ort. parlaklık: ${avgLuma.toFixed(1)}).`);
        }
      } catch (err) {
        this.log(`UYARI: Görüntü parlaklık kontrolü yapılamadı: ${err.message}`);
      }
    }
  }

  global.EvalBeeCameraManager = new CameraManager();
})(window);
