/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * ket4tec (NAS_CLOUD#271): камера на плитке включается и выключается плавно, за 1 с.
 * Вкл: видео проявляется поверх облака по первому целому (не чёрному и не обрезанному) кадру — без скачка и пустого поля.
 * Выкл: гаснет копия последнего настоящего кадра, под ней облако.
 * iOS Safari (запись владельца 16.11): любая перестройка слоя в момент перехода — смена position у обёртки, новый канвас
 * в DOM — давала 1–2 пустых кадра (белый/чёрный). Поэтому обёртка всё время в одном слое (k7call.scss, .k4-vf),
 * копия кадра — постоянный канвас поверх видео: на переходах меняется только opacity.
 * Выкл (замер в симуляторе 17.11): кадры MediaStream идут на экран мимо главного потока, а наши стили — только со следующей
 * отрисовкой, главный поток после выкл занят до 0,1–0,7 с. Поэтому копия обновляется каждый кадр, при выкл видео
 * прячется в том же шаге, что проявляется копия, а сам трек гасится позже (LocalMediaModel.disableVideo, k4videoLeaving).
 */
import { onBeforeUnmount, reactive } from 'vue'

export const FADE_MS = 1000
// кадр так и не пришёл (или камера правда чёрная) — проявляем как есть. Больше, чем ожидание детекции
// плюс сторожок FaceFrame (1,5 + 2 с): при откате на исходную камеру плитка проявляется уже по её кадру
const WAIT_MS = 5000
// смена потока на той же плитке: дольше не держим старый кадр, даже если нового нет
const SWAP_WAIT_MS = 800

/**
 * Целый кадр: не чёрный в середине и у каждого края. Первые кадры iOS бывают картинкой поменьше
 * посередине прозрачного поля (запись владельца 16.11) — такой кадр не проявляем и не храним.
 *
 * @param {HTMLVideoElement} v видео
 * @return {boolean}
 */
export function hasPicture(v) {
	try {
		const c = document.createElement('canvas')
		c.width = c.height = 8
		const x = c.getContext('2d')
		x.drawImage(v, 0, 0, 8, 8)
		const p = x.getImageData(0, 0, 8, 8).data
		const lit = (cx, cy) => p[(cy * 8 + cx) * 4] > 16 || p[(cy * 8 + cx) * 4 + 1] > 16 || p[(cy * 8 + cx) * 4 + 2] > 16
		// у края достаточно непрозрачного пикселя: поле вокруг маленького кадра iOS прозрачное, а тёмная комната — нет
		// (NAS_CLOUD#279 п.4: иначе в темноте включение камеры ждало 5 с)
		const edge = (cx, cy) => p[(cy * 8 + cx) * 4 + 3] > 0 || lit(cx, cy)
		const any = (f) => [0, 1, 2, 3, 4, 5, 6, 7].some(f)
		return (lit(3, 3) || lit(4, 4) || lit(3, 4) || lit(4, 3))
			&& any((i) => edge(i, 0)) && any((i) => edge(i, 7)) && any((i) => edge(0, i)) && any((i) => edge(7, i))
	} catch (e) {
		return true
	}
}

/**
 * @param {object} [options] настройки плитки
 * @param {boolean} [options.local] собственная камера участника
 * @return {{state: {shown: boolean, opaque: boolean, full: boolean}, set: Function}} состояние плитки и переключатель
 */
export function useK4VideoFade({ local = false } = {}) {
	let recovered = false
	// shown — обёртка видео на экране; opaque — непрозрачна; full — проявилась, облако под ней не нужно
	const state = reactive({ shown: false, opaque: false, full: false })
	let tok = 0
	let timer = 0
	// пока камера показана, копия каждого кадра (rVFC; без него раз в 300 мс) в постоянный канвас: к сигналу «выкл»
	// трек может быть уже подменён и видео отдаёт чёрное 2×2 (замер на test2), снимать в этот момент поздно
	let keeper = 0
	let live = 0
	let leaving = false
	const snap = document.createElement('canvas')
	snap.style.opacity = '0'
	let hasSnap = false
	const stopKeep = () => {
		clearInterval(keeper)
		keeper = 0
		live++
	}
	const startKeep = (getVideo) => {
		stopKeep()
		const v = getVideo()
		keep(v)
		if (!v?.requestVideoFrameCallback) {
			keeper = setInterval(() => keep(getVideo()), 300)
			return
		}
		const id = live
		const f = () => {
			if (id === live) {
				keep(v)
				v.requestVideoFrameCallback(f)
			}
		}
		v.requestVideoFrameCallback(f)
	}

	/**
	 * Копия текущего кадра в snap (до 480 px по ширине), канвас — сразу за видео. Так он уже на экране
	 * (прозрачный), когда понадобится: вставка в момент «выкл» и была пустым кадром в Safari.
	 *
	 * @param {HTMLVideoElement} v видео
	 * @return {boolean} кадр снят
	 */
	const keep = (v) => {
		if (!v) {
			return false
		}
		if (snap.previousElementSibling !== v) {
			v.after(snap)
		}
		snap.className = v.className + ' k4-vsnap'
		snap.style.transform = v.style.transform
		if (v.videoWidth < 16 || v.readyState < 2 || !hasPicture(v)) {
			return false
		}
		try {
			const k = Math.min(1, 480 / v.videoWidth)
			const w = Math.round(v.videoWidth * k)
			const h = Math.round(v.videoHeight * k)
			if (snap.width !== w || snap.height !== h) {
				snap.width = w
				snap.height = h
			}
			snap.getContext('2d').drawImage(v, 0, 0, w, h)
			hasSnap = true
			return true
		} catch (e) {
			return false
		}
	}

	const later = (t, fn) => {
		clearTimeout(timer)
		timer = setTimeout(() => t === tok && fn(), FADE_MS)
	}

	/**
	 * @param {boolean} on камера показана
	 * @param {() => HTMLVideoElement} getVideo
	 */
	function set(on, getVideo) {
		// уже гаснет (сигнал «скоро выкл», затем сам выкл) — не начинать заново
		if (!on && (!state.shown || leaving)) {
			return
		}
		const t = ++tok
		cancelSwap()
		clearTimeout(timer)
		if (!on) {
			recovered = false
			leaving = true
			stopKeep()
			const v = getVideo()
			v?.pause()
			// гаснет последний настоящий кадр, а не чёрное; живое видео под копией не просвечивает
			snap.style.opacity = hasSnap ? '1' : '0'
			if (v && hasSnap) {
				v.style.visibility = 'hidden'
			}
			state.opaque = false
			state.full = false
			later(t, () => {
				leaving = false
				snap.style.opacity = '0'
				state.shown = false
				const v = getVideo()
				if (v) {
					v.style.visibility = ''
				}
				v?.play()?.catch(() => {})
			})
			return
		}
		leaving = false
		snap.style.opacity = '0'
		hasSnap = false
		const v0 = getVideo()
		if (v0) {
			v0.style.visibility = ''
		}
		state.shown = true
		state.full = false
		state.opaque = false
		getVideo()?.play()?.catch(() => {})
		const t0 = performance.now()
		// новый кадр после включения: прошлый замерший кадр (или кадр до подмены трека) не в счёт
		let fresh = null
		let ct0 = 0
		let stalled = null
		const poll = () => {
			if (t !== tok) {
				return
			}
			const v = getVideo()
			if (v && fresh === null) {
				fresh = !v.requestVideoFrameCallback
				ct0 = v.currentTime
				v.requestVideoFrameCallback?.(() => {
					fresh = true
				})
			} else if (v && !fresh && v.currentTime !== ct0) {
				fresh = true // NAS_CLOUD#279 п.3: rVFC молчит (iOS, прозрачная плитка) — новый кадр видно по ходу времени
			}
			// WebKit иногда проигрывает локальный поток с размером 0×0.
			// Перепривязываем только плеер, не меняя захват и отправляемый трек.
			if (local && !recovered) {
				const stream = v?.srcObject
				const track = stream?.getVideoTracks?.()[0]
				if (!track || track.readyState !== 'live' || !track.enabled || track.muted || v.paused
					|| v.readyState < 2 || v.videoWidth || v.videoHeight || document.hidden) {
					stalled = null
				} else if (stalled?.stream !== stream || stalled.track !== track || stalled.video !== v) {
					stalled = { stream, track, video: v, at: performance.now(), time: v.currentTime }
				} else if (performance.now() - stalled.at >= 750 && v.currentTime > stalled.time) {
					recovered = true
					v.srcObject = null
					v.srcObject = stream
					v.play()?.catch(() => {})
				}
			}
			if ((fresh && v.readyState >= 2 && v.videoWidth && hasPicture(v)) || performance.now() - t0 > WAIT_MS) {
				state.opaque = true
				later(t, () => {
					state.full = true
				})
				startKeep(getVideo)
				return
			}
			timer = setTimeout(poll, 50)
		}
		poll()
	}

	/**
	 * ket4tec (NAS_CLOUD#159): крупная плитка переиспользуется при смене говорящего, у <video> подменяют srcObject. Safari в этот момент
	 * отдаёт пустое поле на 0,15-0,2 с. Вызывать ДО подмены: копия последнего кадра ложится поверх видео и держится, пока новый поток
	 * не даст первый целый кадр; затем мгновенно снимается (без фейда и масштаба).
	 *
	 * @param {() => HTMLVideoElement} getVideo
	 */
	// смена потока: своё поколение, чтобы повторная смена (A -> B -> A) и set() отменяли прежний опрос
	let swapGen = 0
	let swapTimer = 0
	let swapRvfc = 0
	let swapVideo = null
	let swapping = false
	const dropSwapPoll = () => {
		swapGen++
		clearTimeout(swapTimer)
		if (swapRvfc) {
			swapVideo?.cancelVideoFrameCallback?.(swapRvfc)
			swapRvfc = 0
		}
	}
	const cancelSwap = () => {
		dropSwapPoll()
		swapping = false
	}

	function swap(getVideo) {
		const v = getVideo()
		if (!v || leaving || !state.opaque) {
			return
		}
		if (swapping) {
			// повторная смена, пока держится прежний снимок: он остаётся как есть (не переснимаем пустое поле), ждём заново
			dropSwapPoll()
		} else {
			if (!keep(v)) {
				return
			}
			stopKeep()
			snap.style.opacity = '1'
			swapping = true
		}
		swapVideo = v
		const g = swapGen
		const t0 = performance.now()
		let fresh = false
		let ct0 = -1
		const poll = () => {
			if (g !== swapGen) {
				return
			}
			if (ct0 < 0) {
				ct0 = v.currentTime
				swapRvfc = v.requestVideoFrameCallback?.(() => {
					swapRvfc = 0
					fresh = true
				}) || 0
			} else if (v.currentTime !== ct0) {
				fresh = true // как в set(): rVFC мог промолчать на подмене srcObject (Safari) - новый кадр видно по ходу времени
			}
			if ((fresh && v.readyState >= 2 && v.videoWidth && hasPicture(v)) || performance.now() - t0 > SWAP_WAIT_MS) {
				cancelSwap()
				snap.style.opacity = '0'
				startKeep(getVideo)
				return
			}
			swapTimer = setTimeout(poll, 30)
		}
		// подмена идёт сразу после вызова: первый опрос - после неё
		swapTimer = setTimeout(poll, 0)
	}

	onBeforeUnmount(() => {
		cancelSwap()
		tok++
		clearTimeout(timer)
		stopKeep()
		snap.remove()
	})

	return { state, set, swap }
}
