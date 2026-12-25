/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

// NAS_CLOUD#160: откат кадра по лицу — текст по причине, «Выкл» только до перезагрузки, камера не чёрная
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import FaceFrame, { FALLBACK_TEXT, getFaceFrameLevel, setFaceFrameLevel } from './FaceFrame.js'
import TrackToStream from './TrackToStream.js'

const showWarning = vi.hoisted(() => vi.fn())
const wasm = vi.hoisted(() => ({ fileset: () => new Promise(() => {}) }))
vi.mock('@nextcloud/dialogs', () => ({ showWarning }))
vi.mock('@mediapipe/tasks-vision', () => ({}))
vi.mock('../effects/virtual-background/VideoStreamBackgroundEffect.js', () => ({ getWasmFileset: () => wasm.fileset() }))

const KEY = 'k4FaceFrameLevel'
const vproto = window.HTMLVideoElement.prototype
const saved = {}
let ff

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] })
	window.MediaStream = function(tracks = []) {
		this.addTrack = (track) => tracks.push(track)
		this.removeTrack = (track) => tracks.splice(tracks.indexOf(track), 1)
		this.getTracks = () => tracks
	}
	window.HTMLMediaElement.prototype.play = () => Promise.resolve()
	for (const k of ['videoWidth', 'videoHeight', 'readyState']) {
		saved[k] = Object.getOwnPropertyDescriptor(vproto, k)
	}
	Object.defineProperty(vproto, 'videoWidth', { configurable: true, get: () => 640 })
	Object.defineProperty(vproto, 'videoHeight', { configurable: true, get: () => 360 })
	Object.defineProperty(vproto, 'readyState', { configurable: true, get: () => 4 })
	vi.spyOn(console, 'error').mockImplementation(() => {})
	showWarning.mockClear()
	// выбор человека — «Авто», сохранён
	setFaceFrameLevel('off')
	setFaceFrameLevel('auto')
	expect(localStorage.getItem(KEY)).toBe('auto')
})

afterEach(() => {
	ff?.destroy()
	for (const [k, dsc] of Object.entries(saved)) {
		if (dsc) {
			Object.defineProperty(vproto, k, dsc)
		} else {
			delete vproto[k]
		}
	}
	vi.useRealTimers()
	vi.restoreAllMocks()
})

function start({ drawImage = () => {} } = {}) {
	const listeners = []
	const out = { stop: vi.fn(), addEventListener: (ev, fn) => ev === 'ended' && listeners.push(fn), removeEventListener() {} }
	window.HTMLCanvasElement.prototype.captureStream = () => ({ getVideoTracks: () => [out] })
	window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage, getImageData: () => ({ data: [255, 255, 255, 255] }) })
	ff = new FaceFrame('call')
	const track = { id: 'cam', kind: 'video', enabled: true, readyState: 'live', addEventListener() {}, removeEventListener() {} }
	ff._setInputTrack('default', track)
	return { out, track, listeners }
}

function expectFallback(track, kind) {
	expect(ff.path).toBe('fallback')
	expect(ff.getOutputTrack()).toBe(track) // исходная камера, не чёрный канвас
	expect(getFaceFrameLevel()).toBe('off')
	expect(localStorage.getItem(KEY)).toBe('auto') // выбор человека не затёрт
	expect(showWarning).toHaveBeenCalledTimes(1)
	expect(showWarning).toHaveBeenCalledWith(FALLBACK_TEXT[kind])
}

describe('FaceFrame: откат', () => {
	// первым: общий детектор кешируется в модуле, отказ сбрасывает кеш
	// NAS_CLOUD#271: без детектора кадр не отдаёт сырую камеру — остаётся канвас с центральным кропом, без слежения
	test('детектор не загрузился -> канвас с кадром на месте, текст про распознаватель, выбор не тронут', async () => {
		wasm.fileset = () => Promise.reject(new Error('no WebGL'))
		const { out } = start()
		const replaceTrack = vi.fn()
		ff.on('outputTrackSet', replaceTrack)
		await vi.advanceTimersByTimeAsync(600)
		expect(ff.path).toBe('frozen')
		expect(ff._digital.published).toBe(true)
		expect(ff.getOutputTrack()).toBe(out)
		expect(replaceTrack).not.toHaveBeenCalled()
		expect(ff.window).toMatchObject({ cx: 0.5, cy: 0.5 })
		expect([ff._digital.canvas.width, ff._digital.canvas.height]).toEqual([360, 360]) // NAS_CLOUD#172: выход — квадрат по короткой стороне
		expect(getFaceFrameLevel()).toBe('auto')
		expect(showWarning).toHaveBeenCalledTimes(1)
		expect(showWarning).toHaveBeenCalledWith(FALLBACK_TEXT.detector)
		wasm.fileset = () => new Promise(() => {})
	})

	test.each(['detectorFallback', 'error'])('включение в звонке: %s оставляет исходный трек у отправителя', async (kind) => {
		setFaceFrameLevel('off')
		const { track, out } = start({
			drawImage() {
				if (kind === 'error') {
					throw new Error('InvalidStateError')
				}
			},
		})
		const sent = new TrackToStream()
		sent.addInputTrackSlot('video')
		ff.connectTrackSink('default', sent, 'video')
		const replaceTrack = vi.fn()
		sent.on('trackReplaced', replaceTrack)
		if (kind === 'detectorFallback') {
			wasm.fileset = () => Promise.reject(new Error('no WebGL'))
		}

		setFaceFrameLevel('auto')
		expect(sent.getStream().getTracks()).toEqual([track])
		await vi.advanceTimersByTimeAsync(2250)
		expectFallback(track, kind)
		expect(sent.getStream().getTracks()).toEqual([track])
		expect(replaceTrack).not.toHaveBeenCalled()
		expect(out.stop).toHaveBeenCalledTimes(1)
		wasm.fileset = () => new Promise(() => {})
	})

	test('включение в звонке: обработанный трек сменяет исходный только после успешной пробы', async () => {
		setFaceFrameLevel('off')
		const { track, out } = start()
		const sent = new TrackToStream()
		sent.addInputTrackSlot('video')
		ff.connectTrackSink('default', sent, 'video')

		setFaceFrameLevel('auto')
		await vi.advanceTimersByTimeAsync(500)
		expect(sent.getStream().getTracks()).toEqual([track])
		await vi.advanceTimersByTimeAsync(1250)
		expect(sent.getStream().getTracks()).toEqual([out])
		expect(out.stop).not.toHaveBeenCalled()
	})

	test.each(['input', 'output'])('%s: одна попытка после нового кадра, ручное выключение отменяет её', async (kind) => {
		let frame
		vproto.requestVideoFrameCallback = vi.fn((cb) => {
			frame = cb
			return 1
		})
		vproto.cancelVideoFrameCallback = vi.fn()
		const { track } = start()
		ff._fallback(ff._digital, kind, 'interrupted')
		expect(ff.path).toBe('fallback')
		expect(getFaceFrameLevel()).toBe('auto')
		const apply = vi.spyOn(ff, '_apply')
		frame(0, { presentedFrames: 1 })
		expect(apply).not.toHaveBeenCalled()
		frame(0, { presentedFrames: 1 })
		expect(apply).not.toHaveBeenCalled()
		frame(0, { presentedFrames: 2 })
		expect(apply).toHaveBeenCalledTimes(1)
		ff._fallback(ff._digital, kind, 'again')
		expect(ff._recovery).toBeNull()
		delete vproto.requestVideoFrameCallback
		delete vproto.cancelVideoFrameCallback
	})

	test('ручное отключение кадрирования отменяет ожидающий кадр', () => {
		let frame
		vproto.requestVideoFrameCallback = vi.fn((cb) => {
			frame = cb
			return 1
		})
		vproto.cancelVideoFrameCallback = vi.fn()
		start()
		ff._fallback(ff._digital, 'input', 'interrupted')
		setFaceFrameLevel('off')
		const apply = vi.spyOn(ff, '_apply')
		frame()
		expect(apply).not.toHaveBeenCalled()
		delete vproto.requestVideoFrameCallback
		delete vproto.cancelVideoFrameCallback
	})

	test.each(['camera', 'destroy'])('ожидание кадра отменяется: %s', (action) => {
		let frame
		vproto.requestVideoFrameCallback = vi.fn((cb) => {
			frame = cb
			return 1
		})
		vproto.cancelVideoFrameCallback = vi.fn()
		const { track } = start()
		ff._fallback(ff._digital, 'output', 'stalled')
		if (action === 'camera') {
			track.enabled = false
			ff._handleInputTrackEnabled('default', false)
		} else {
			ff.destroy()
		}
		const apply = vi.spyOn(ff, '_apply')
		frame()
		expect(apply).not.toHaveBeenCalled()
		expect(vproto.cancelVideoFrameCallback).toHaveBeenCalled()
		delete vproto.requestVideoFrameCallback
		delete vproto.cancelVideoFrameCallback
	})

	test('поздний отказ детектора: исходный трек возвращается, следующий кадр не запрашивается', async () => {
		setFaceFrameLevel('off')
		const { track, out } = start()
		setFaceFrameLevel('auto')
		await vi.advanceTimersByTimeAsync(1750)
		expect(ff.getOutputTrack()).toBe(out)

		ff._digital.detector = {
			detectForVideo() {
				throw new Error('detector stopped')
			},
		}
		ff._digital.nextDetectAt = 0
		const scheduleFrame = vi.spyOn(window, 'requestAnimationFrame')
		await vi.advanceTimersByTimeAsync(600)

		expectFallback(track, 'detectorFallback')
		expect(scheduleFrame).not.toHaveBeenCalled()
		expect(out.stop).toHaveBeenCalledTimes(1)
	})

	test('выходной трек кончился сам -> исходная камера, текст про сбой видео', async () => {
		const { out, track, listeners } = start()
		await vi.advanceTimersByTimeAsync(500)
		expect(ff.getOutputTrack()).toBe(out)
		listeners.forEach((fn) => fn())
		expect(ff.path).toBe('fallback')
		expect(ff.getOutputTrack()).toBe(track)
		expect(getFaceFrameLevel()).toBe('auto')
	})

	test('отрисовка бросила исключение -> откат сразу, без ожидания сторожка', async () => {
		const { track } = start({
			drawImage() {
				throw new Error('InvalidStateError')
			},
		})
		await vi.advanceTimersByTimeAsync(1600) // NAS_CLOUD#271: первая отрисовка — после ожидания детекции
		expectFallback(track, 'error')
	})

	test('откат действует до перезагрузки: новый выбор человека снова включает и сохраняется', async () => {
		wasm.fileset = () => new Promise(() => {})
		const { track } = start({
			drawImage() {
				throw new Error('x')
			},
		})
		await vi.advanceTimersByTimeAsync(1600)
		expect(ff.getOutputTrack()).toBe(track)
		localStorage.removeItem(KEY)
		setFaceFrameLevel('auto')
		expect(localStorage.getItem(KEY)).toBe('auto')
	})

	test('тексты разные для каждой причины', () => {
		const texts = Object.values(FALLBACK_TEXT)
		expect(new Set(texts).size).toBe(texts.length)
		expect(FALLBACK_TEXT.lowFps).toMatch(/мощности/)
	})
})
