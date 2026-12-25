/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const user = vi.hoisted(() => ({ cur: { uid: 'u' } }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => user.cur }))
vi.mock('@nextcloud/axios', () => ({ default: { get: vi.fn(() => Promise.reject(new Error('403'))) } }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (u) => u }))
vi.mock('./calllog.js', () => ({ calllog: vi.fn() }))
vi.mock('../components/CallView/k4draw/useDrawing.js', () => ({ state: {} }))

import axios from '@nextcloud/axios'
import { calllog } from './calllog.js'
import { audioProtection, classify, inboundSources, k4stats, outboundLayers, physicalTile, sample, startK4stats, stopK4stats } from './k4stats.js'

function rep(ts, o = {}) {
	return new Map([
		['ia', { type: 'inbound-rtp', kind: 'audio', timestamp: ts, bytesReceived: o.ab ?? 0, packetsReceived: o.pa ?? 0, packetsLost: o.lost ?? 0, jitter: o.jitter ?? 0.01 }],
		['iv', { type: 'inbound-rtp', kind: 'video', timestamp: ts, bytesReceived: o.vb ?? 0, packetsReceived: o.pv ?? 0, packetsLost: 0, ...(o.fps === undefined ? {} : { framesPerSecond: o.fps }) }],
		['cp', { type: 'candidate-pair', nominated: true, state: 'succeeded', timestamp: ts, currentRoundTripTime: o.rtt, localCandidateId: 'l', remoteCandidateId: 'r' }],
		['l', { type: 'local-candidate', candidateType: o.lt ?? 'host', protocol: 'udp' }],
		['r', { type: 'remote-candidate', candidateType: o.rt ?? 'srflx' }],
	])
}

describe('inbound video dimensions', () => {
	it('сохраняет фактический размер декодера для каждого источника', () => {
		const report = new Map([['v', { type: 'inbound-rtp', kind: 'video', frameWidth: 640, frameHeight: 360, framesPerSecond: 24 }]])
		expect(inboundSources(null, report)[0]).toMatchObject({ w: 640, h: 360, fps: 24 })
	})
})

describe('видеодиагностика', () => {
	it('каждый слой имеет отдельный размер и прирост байт; отсутствующие данные не считаются нулями', () => {
		const previous = new Map([['q', { type: 'outbound-rtp', ssrc: 1, bytesSent: 10 }]])
		const report = new Map([
			['q', { type: 'outbound-rtp', kind: 'video', ssrc: 1, rid: 'q', active: true, frameWidth: 320, frameHeight: 180, bytesSent: 50 }],
			['h', { type: 'outbound-rtp', kind: 'video', rid: 'h', active: false, frameWidth: 1280, frameHeight: 720 }],
		])
		expect(outboundLayers(report, previous)).toMatchObject([
			{ rid: 'q', active: 1, w: 320, h: 180, bytes: 40 },
			{ rid: 'h', active: 0, w: 1280, h: 720, bytes: null },
		])
	})

	it('берёт крупную видимую плитку нужной сессии и учитывает DPR', () => {
		const tile = (id, w, h) => ({ dataset: { tileSessionId: id }, getBoundingClientRect: () => ({ width: w, height: h }) })
		const root = { querySelectorAll: () => [tile('s', 100, 50), tile('other', 900, 900), tile('s', 300, 200), tile('s', 0, 0)] }
		expect(physicalTile('s', root, 2)).toEqual({ w: 600, h: 400 })
		expect(physicalTile('missing', root, 2)).toBeNull()
	})
})

describe('sample', () => {
	it('Chrome: битрейт, потери, задержка, дрожание, fps, путь', () => {
		const s = sample(rep(0, { vb: 0, pa: 0 }), rep(3000, { ab: 30000, vb: 360000, pa: 90, lost: 10, rtt: 0.08, fps: 24 }))
		expect(s).toMatchObject({ kbps: 1040, loss: 10, rtt: 80, jit: 10, fps: 24, path: 'srflx', proto: 'udp' })
	})

	it('Safari: нет framesPerSecond и RTT -> null, не 0', () => {
		const s = sample(rep(0), rep(3000, { vb: 3000, pa: 10 }))
		expect(s.fps).toBeNull()
		expect(s.rtt).toBeNull()
	})

	it('первый замер без прошлого и сброс счётчиков дают null', () => {
		expect(sample(null, rep(3000, { vb: 5 })).kbps).toBeNull()
		const s = sample(rep(0, { vb: 9000, pa: 100 }), rep(3000, { vb: 10, pa: 5 }))
		expect(s.kbps).toBeNull()
		expect(s.loss).toBeNull()
	})

	it('out: верхний активный слой simulcast и число слоёв (NAS_CLOUD#375)', () => {
		const L = (w, h, fps) => ({ type: 'outbound-rtp', kind: 'video', timestamp: 1, bytesSent: 1, frameWidth: w, frameHeight: h, framesPerSecond: fps })
		const r = new Map([['q', L(480, 270, 30)], ['h', L(1920, 1080, 30)], ['m', L(960, 540, 30)], ['off', L(0, 0, 0)]])
		expect(sample(null, r, 'out').out).toBe('1920x1080@30 ×3')
		expect(sample(null, rep(1), 'out').out).toBeNull()
		// отключённый слой и слой без кадров/с в out не попадают
		const off = new Map([['a', { ...L(1920, 1080, 30), active: false }], ['b', L(1280, 720, undefined)]])
		expect(sample(null, off, 'out').out).toBeNull()
	})

	it('путь: relay сильнее srflx и host', () => {
		expect(sample(null, rep(1, { lt: 'host', rt: 'relay' })).path).toBe('relay')
		expect(sample(null, rep(1, { lt: 'host', rt: 'host' })).path).toBe('host')
	})
})

const base = { loss: 0, rtt: 50, jit: 5, fps: 25, ab: 1, vb: 1 }

describe('classify', () => {
	const run = (samples, flags) => {
		let st = null
		const all = []
		for (const s of samples) {
			const r = classify(st, s, flags)
			st = r.state
			all.push(r)
		}
		return all
	}

	it('включается после 2 замеров подряд, один раз на вход', () => {
		const r = run([{ ...base, loss: 6 }, { ...base, loss: 6 }, { ...base, loss: 7 }], {})
		expect(r.map((x) => x.changes.length)).toEqual([0, 1, 0])
		expect(r[2].warn).toEqual([{ w: 'loss', lvl: 'yellow' }])
	})

	it('один плохой замер между хорошими не включает', () => {
		expect(run([{ ...base, loss: 20 }, base, { ...base, loss: 20 }], {}).every((x) => !x.warn.length)).toBe(true)
	})

	it('гаснет после 3 хороших', () => {
		const bad = { ...base, rtt: 900 }
		const r = run([bad, bad, base, base, base], {})
		expect(r[1].warn).toEqual([{ w: 'rtt', lvl: 'red' }])
		expect(r[3].warn).toHaveLength(1)
		expect(r[4].warn).toHaveLength(0)
		expect(r[4].changes).toEqual([{ w: 'rtt', lvl: 'red', on: 0 }])
	})

	it('обрыв, нет видео/звука, рывки, свой канал, поток встал', () => {
		const flags = { conn: 'failed', videoAvailable: true, audioAvailable: true, own: 'red' }
		const r = run([{ ...base, ab: 0, vb: 0, fps: 5 }, { ...base, ab: 0, vb: 0, fps: 5 }], flags)
		expect(r[1].warn.map((x) => x.w).sort()).toEqual(['drop', 'fps', 'noaudio', 'novideo', 'own', 'stall'])
	})

	it('stall (NAS_CLOUD#183): встали все включённые потоки; заблокированное видео и выключенное не считаются; гаснет с первым байтом', () => {
		const zero = { ...base, ab: 0, vb: 0 }
		const r = run([zero, zero, base], { audioAvailable: true, videoAvailable: true })
		expect(r[1].warn.map((x) => x.w)).toContain('stall')
		expect(r[2].warn.map((x) => x.w)).not.toContain('stall')
		const onlyAudio = { ...base, vb: 0 }
		expect(run([onlyAudio, onlyAudio], { audioAvailable: true, videoAvailable: true, videoBlocked: true })[1].warn.map((x) => x.w)).not.toContain('stall')
		expect(run([zero, zero], { audioAvailable: false, videoAvailable: false })[1].warn.map((x) => x.w)).not.toContain('stall')
	})

	it('Safari (null) не даёт предупреждений', () => {
		const n = { kbps: null, loss: null, rtt: null, jit: null, fps: null, ab: null, vb: null }
		expect(run([n, n, n], { videoAvailable: true }).every((x) => !x.warn.length)).toBe(true)
	})
})

describe('рантайм', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => {
		stopK4stats()
		vi.useRealTimers()
		calllog.mockClear()
	})

	it('rtc_stats раз в 15 с, rtc_path один раз, ключи a-z до 12, по пиру в k4stats', async () => {
		let n = 0
		const pc = {
			getStats: vi.fn(async () => {
				n++
				return rep(n * 3000, { vb: n * 30000, pa: n * 10, rtt: 0.05, fps: 20 })
			}),
		}
		const mdl = { get: (k) => ({ peerId: 'peer1234567', peer: { pc }, connectionState: 'connected', videoAvailable: true, audioAvailable: false })[k] }
		const on = () => {}
		startK4stats({ token: 't', local: { get: () => undefined }, collection: { callParticipantModels: [mdl] }, localMedia: { on, off: on } })
		await vi.advanceTimersByTimeAsync(14000)
		expect(calllog.mock.calls.filter((c) => c[0] === 'rtc_stats')).toHaveLength(0)
		await vi.advanceTimersByTimeAsync(1500)
		expect(calllog.mock.calls.filter((c) => c[0] === 'rtc_stats')).toHaveLength(1)
		await vi.advanceTimersByTimeAsync(15000)
		expect(calllog.mock.calls.filter((c) => c[0] === 'rtc_stats')).toHaveLength(2)
		expect(calllog.mock.calls.filter((c) => c[0] === 'rtc_path')).toHaveLength(1)
		expect(k4stats.peers.peer1234567.kbps).toBe(80)
		for (const [, d] of calllog.mock.calls) {
			for (const k of Object.keys(d || {})) {
				expect(k).toMatch(/^[a-z]{1,12}$/)
			}
		}
		expect(Object.keys(calllog.mock.calls.find((c) => c[0] === 'rtc_stats')[1]).length).toBeLessThanOrEqual(12)
		stopK4stats()
		expect(k4stats.peers).toEqual({})
	})

	function start(models = [], local = { get: () => undefined }, camera = null) {
		const h = {}
		const localMedia = { on: (e, f) => Object.assign(h, { [e]: f }), off: () => {}, getWebRtc: () => camera ? { webrtc: { _mediaDevicesSource: { getOutputTrack: () => camera } } } : null }
		startK4stats({ token: 't', local, collection: { callParticipantModels: models }, localMedia })
		return h
	}

	it('пишет геометрию, запрос слоя и каждый исходящий слой в допустимом формате', async () => {
		let n = 0
		const received = { getStats: async () => new Map([['v', { type: 'inbound-rtp', kind: 'video', frameWidth: 640, frameHeight: 360, framesPerSecond: 24 }]]) }
		const sent = { getStats: async () => {
			n++
			return new Map([
				['q', { type: 'outbound-rtp', kind: 'video', rid: 'q', active: true, frameWidth: 320, frameHeight: 180, bytesSent: n * 100 }],
				['h', { type: 'outbound-rtp', kind: 'video', rid: 'h', active: true, frameWidth: 1280, frameHeight: 720, bytesSent: n * 400 }],
				['source', { type: 'media-source', kind: 'video', width: 720, height: 720, framesPerSecond: 30 }],
			])
		} }
		const model = { get: (k) => ({ peerId: 'peer123', nextcloudSessionId: 'sid', peer: { pc: received, substream: 2 } })[k] }
		const local = { get: (k) => k === 'peer' ? { pc: sent } : undefined }
		const el = document.createElement('div')
		el.dataset.tileSessionId = 'sid'
		el.getBoundingClientRect = () => ({ width: 320, height: 180 })
		document.body.appendChild(el)
		try {
			start([model], local, { getSettings: () => ({ width: 1920, height: 1080, frameRate: 30 }) })
			await vi.advanceTimersByTimeAsync(15500)
			expect(calllog).toHaveBeenCalledWith('rtc_video', expect.objectContaining({ peer: 'peer12', w: 640, h: 360, fps: 24 }))
			expect(calllog).toHaveBeenCalledWith('rtc_view', expect.objectContaining({ peer: 'peer12', req: 2, w: 320 * window.devicePixelRatio, h: 180 * window.devicePixelRatio }))
			expect(calllog).toHaveBeenCalledWith('rtc_layer', expect.objectContaining({ rid: 'q', w: 320, h: 180, bytes: 100 }))
			expect(calllog).toHaveBeenCalledWith('rtc_layer', expect.objectContaining({ rid: 'h', w: 1280, h: 720, bytes: 400 }))
			expect(calllog).toHaveBeenCalledWith('rtc_source', { w: 720, h: 720, fps: 30 })
			expect(calllog).toHaveBeenCalledWith('rtc_capture', { w: 1920, h: 1080, fps: 30 })
			for (const [, fields] of calllog.mock.calls) {
				expect(Object.keys(fields)).toHaveLength(Math.min(Object.keys(fields).length, 12))
				for (const key of Object.keys(fields)) {
					expect(key).toMatch(/^[a-z]{1,12}$/)
				}
			}
		} finally {
			el.remove()
		}
	})

	it('measures each kind and caps all video only after sustained audio loss, then restores', async () => {
		let n = 0
		let good = false
		let received = 0
		let lost = 0
		const pc = { getStats: vi.fn(async () => {
			n++
			received += good ? 100 : 90
			lost += good ? 0 : 10
			return rep(n * 3000, { ab: n * 1000, vb: n * 5000, pa: received, lost, pv: n * 100 })
		}) }
		const setGuard = vi.fn()
		const model = { get: (k) => ({ peerId: 'peer1234567', peer: { pc }, audioAvailable: true })[k], setK4AudioProtection: setGuard }
		start([model])
		await vi.advanceTimersByTimeAsync(12500)
		expect(setGuard).toHaveBeenLastCalledWith(true)
		expect(calllog).toHaveBeenCalledWith('audio_guard', { on: 1 })
		await vi.advanceTimersByTimeAsync(3000)
		expect(calllog).toHaveBeenCalledWith('rtc_inbound', expect.objectContaining({ peer: 'peer12', kind: 'audio', loss: 10, packets: 90, lost: 10 }))
		expect(calllog).toHaveBeenCalledWith('rtc_inbound', expect.objectContaining({ peer: 'peer12', kind: 'video', loss: 0, packets: 100 }))
		good = true
		await vi.advanceTimersByTimeAsync(30000)
		expect(setGuard).toHaveBeenLastCalledWith(false)
		expect(calllog).toHaveBeenCalledWith('audio_guard', { on: 0 })
	})

	it('media: on берётся вторым аргументом (первый — модель)', () => {
		const h = start()
		h['change:audioEnabled']({}, true)
		h['change:videoEnabled']({}, false)
		expect(calllog).toHaveBeenCalledWith('media', { kind: 'a', on: 1, by: 'self' })
		expect(calllog).toHaveBeenCalledWith('media', { kind: 'v', on: 0, by: 'self' })
	})

	it('media: выключение ведущим не даёт второго события by=self', async () => {
		const h = start()
		k4stats.hostMute = Date.now()
		h['change:audioEnabled']({}, false)
		expect(calllog).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1100)
		h['change:audioEnabled']({}, false)
		expect(calllog).toHaveBeenCalledWith('media', { kind: 'a', on: 0, by: 'self' })
	})

	it('обрыв по connectionState виден без peer и при падении getStats; запись живёт при пересоздании', async () => {
		const model = { peer: null, connectionState: 'failed' }
		const mdl = { get: (k) => (k === 'peerId' ? 'peerAAAAAAA' : model[k]) }
		const coll = [mdl]
		start(coll)
		await vi.advanceTimersByTimeAsync(6500)
		expect(k4stats.peers.peerAAAAAAA.warn).toEqual([{ w: 'drop', lvl: 'red' }])
		expect(calllog).toHaveBeenCalledWith('rtc_warn', { peer: 'peerAA', w: 'drop', lvl: 'red', on: 1 })
		coll.length = 0 // модель на миг пропала
		await vi.advanceTimersByTimeAsync(3100)
		expect(k4stats.peers.peerAAAAAAA).toBeDefined()
		await vi.advanceTimersByTimeAsync(9000)
		expect(k4stats.peers.peerAAAAAAA).toBeUndefined()
	})

	it('новый замер не стартует, пока идёт прошлый; после таймаута 5 с сбор продолжается', async () => {
		const pc = { getStats: vi.fn(() => new Promise(() => {})) }
		const mdl = { get: (k) => (k === 'peerId' ? 'peerB' : k === 'peer' ? { pc } : undefined) }
		start([mdl])
		await vi.advanceTimersByTimeAsync(7500)
		expect(pc.getStats).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(2500)
		expect(pc.getStats).toHaveBeenCalledTimes(2)
	})

	it('пустой замер не гасит предупреждение', () => {
		const bad = { ...base, loss: 20 }
		const empty = { kbps: null, loss: null, rtt: null, jit: null, fps: null, ab: null, vb: null }
		let st = classify(classify(null, bad, {}).state, bad, {}).state
		for (let i = 0; i < 5; i++) {
			const r = classify(st, empty, {})
			st = r.state
			expect(r.warn).toEqual([{ w: 'loss', lvl: 'red' }])
		}
	})

	it('feed: гость (нет текущего пользователя) пробу не делает, вошедший делает', () => {
		axios.get.mockClear()
		user.cur = null
		start()
		expect(axios.get).not.toHaveBeenCalled()
		expect(k4stats.testmode).toBe(false)
		stopK4stats()
		user.cur = { uid: 'u' }
		start()
		expect(axios.get).toHaveBeenCalledTimes(1)
	})

	describe('NAS_CLOUD#160', () => {
		const outRep = (n, vb, video = true) => new Map(video
			? [['o', { type: 'outbound-rtp', kind: 'video', timestamp: n * 3000, bytesSent: vb, packetsSent: n, frameWidth: 1280, frameHeight: 720, framesPerSecond: 25, qualityLimitationReason: 'cpu' }]]
			: [['a', { type: 'outbound-rtp', kind: 'audio', timestamp: n * 3000, bytesSent: n * 100, packetsSent: n }]])
		const mkTrack = () => ({ kind: 'video', readyState: 'live', muted: false, enabled: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })
		// vbAt(n): байт видео в n-м замере; null = в отчёте нет видео-RTP
		function startLocal({ videoEnabled = true, vbAt = () => 0 } = {}) {
			let n = 0
			const st = { tracks: [mkTrack()] }
			const pc = { iceConnectionState: 'connected', connectionState: 'connected', addEventListener: vi.fn(), removeEventListener: vi.fn(), getStats: vi.fn(async () => {
				n++
				const vb = vbAt(n)
				return outRep(n, vb, vb !== null)
			}) }
			const local = { get: (k) => (k === 'peer' ? { pc } : k === 'connectionState' ? 'connected' : undefined) }
			const localMedia = { on() {}, off() {}, attributes: { videoEnabled, localStream: { getTracks: () => st.tracks, getVideoTracks: () => st.tracks } } }
			startK4stats({ token: 't', local, collection: { callParticipantModels: [] }, localMedia })
			return { st, pc }
		}
		const ev = (k) => calllog.mock.calls.filter((c) => c[0] === k)
		let skew = 0
		beforeEach(() => {
			skew = 0
			const orig = performance.now.bind(performance)
			vi.spyOn(performance, 'now').mockImplementation(() => orig() + skew)
		})
		afterEach(() => vi.restoreAllMocks())

		it('lag: макс. отклонение шага за интервал, сбрасывается после rtc_health', async () => {
			startLocal({ vbAt: (n) => n * 30000 })
			await vi.advanceTimersByTimeAsync(5000)
			skew = 700 // шаг стал ~1700
			await vi.advanceTimersByTimeAsync(10500)
			const h = ev('rtc_health')
			expect(h).toHaveLength(1)
			expect(h[0][1].lag).toBe(700)
			expect(h[0][1]).toMatchObject({ qlim: 'cpu', encfps: 25, hidden: 0 })
			await vi.advanceTimersByTimeAsync(15000)
			expect(ev('rtc_health')[1][1].lag).toBe(0)
		})

		it('lag/stall не зависят от системных часов', async () => {
			startLocal({ vbAt: (n) => n * 30000 })
			vi.setSystemTime(Date.now() + 3600000)
			await vi.advanceTimersByTimeAsync(5000)
			expect(ev('stall')).toHaveLength(0)
		})

		it('send_zero: не до первого vb>0; после него при нуле раз в интервал; без видео-RTP и при выключенной камере нет', async () => {
			startLocal({ vbAt: () => 0 }) // старт: байт нет
			await vi.advanceTimersByTimeAsync(31000)
			expect(ev('send_zero')).toHaveLength(0)
			stopK4stats()
			startLocal({ vbAt: (n) => (n <= 2 ? n * 30000 : 60000) }) // шло, потом встало
			await vi.advanceTimersByTimeAsync(31000)
			const z = ev('send_zero')
			expect(z.length).toBeGreaterThanOrEqual(2)
			expect(z.length).toBeLessThanOrEqual(3)
			expect(z[0][1]).toEqual({ qlim: 'cpu', lag: 0, trk: 'live', muted: 0, enabled: 1, ice: 'connected', conn: 'connected', hidden: 0 })
			stopK4stats()
			calllog.mockClear()
			startLocal({ vbAt: (n) => (n <= 2 ? n * 30000 : null) }) // видео-RTP пропал из отчёта: не ноль
			await vi.advanceTimersByTimeAsync(31000)
			expect(ev('send_zero')).toHaveLength(0)
			stopK4stats()
			startLocal({ videoEnabled: false, vbAt: (n) => (n <= 2 ? n * 30000 : 60000) })
			await vi.advanceTimersByTimeAsync(31000)
			expect(ev('send_zero')).toHaveLength(0)
		})

		it('send_zero: замена pc во время getStats старого не даёт ложного события (гонка tick/lagStep)', async () => {
			const mkPc = (getStats) => ({ iceConnectionState: 'connected', connectionState: 'connected', addEventListener: vi.fn(), removeEventListener: vi.fn(), getStats })
			let n = 0
			let release
			const hang = new Promise((r) => {
				release = r
			})
			const oldPc = mkPc(vi.fn(() => {
				n++
				return n <= 2 ? Promise.resolve(outRep(n, n * 30000)) : hang.then(() => outRep(n, n * 30000))
			}))
			let m = 0
			let newVb = () => 0
			const newPc = mkPc(vi.fn(async () => outRep(++m, newVb(m))))
			let cur = oldPc
			const local = { get: (k) => (k === 'peer' ? { pc: cur } : k === 'connectionState' ? 'connected' : undefined) }
			const localMedia = { on() {}, off() {}, attributes: { videoEnabled: true, localStream: { getTracks: () => [], getVideoTracks: () => [mkTrack()] } } }
			startK4stats({ token: 't', local, collection: { callParticipantModels: [] }, localMedia })
			await vi.advanceTimersByTimeAsync(7000) // 2 замера старого pc: vb>0
			await vi.advanceTimersByTimeAsync(3000) // замер старого повис
			cur = newPc
			await vi.advanceTimersByTimeAsync(1500) // lagStep увидел новый pc
			release()
			await vi.advanceTimersByTimeAsync(0)
			await vi.advanceTimersByTimeAsync(20000) // новый pc: нули при включённой камере
			expect(newPc.getStats).toHaveBeenCalled()
			expect(ev('send_zero')).toHaveLength(0)
			const from = m
			newVb = (k) => (k <= from + 2 ? k * 30000 : (from + 2) * 30000)
			await vi.advanceTimersByTimeAsync(20000)
			expect(ev('send_zero').length).toBeGreaterThanOrEqual(1)
		})

		it('stall: шаг > 3000 мс; track_state, pc_state, page_state; ключи новых событий валидны', async () => {
			const { st, pc } = startLocal({ vbAt: (n) => n * 30000 })
			await vi.advanceTimersByTimeAsync(2000)
			skew = 4000
			await vi.advanceTimersByTimeAsync(1000)
			expect(ev('stall')[0][1]).toEqual({ ms: 5000, hidden: 0 })
			const fire = (m, name) => m.mock.calls.find((c) => c[0] === name)[1]()
			fire(st.tracks[0].addEventListener, 'mute')
			fire(pc.addEventListener, 'connectionstatechange')
			expect(ev('track_state')[0][1]).toEqual({ kind: 'video', st: 'mute' })
			expect(ev('pc_state')[0][1]).toEqual({ ice: 'connected', conn: 'connected' })
			document.dispatchEvent(new Event('freeze'))
			window.dispatchEvent(new Event('pagehide'))
			expect(ev('page_state')).toHaveLength(1)
			expect(ev('page_state')[0][1]).toEqual({ st: 'freeze' })
			await vi.advanceTimersByTimeAsync(15000)
			for (const k of ['rtc_health', 'stall', 'track_state', 'pc_state', 'page_state']) {
				for (const [, d] of ev(k)) {
					expect(Object.keys(d).length).toBeLessThanOrEqual(12)
					Object.keys(d).forEach((x) => {
						expect(x).toMatch(/^[a-z]{1,12}$/)
						expect(['ev', 'room', 't', 'dt', 'sess', 'ty']).not.toContain(x) // их выбрасывает parse_client на сервере
					})
				}
			}
		})

		it('замена дорожки: со старой подписки сняты, событие со старой не пишется; stop снимает всё', async () => {
			const { st, pc } = startLocal({ vbAt: (n) => n * 30000 })
			await vi.advanceTimersByTimeAsync(1500)
			const old = st.tracks[0]
			const oldFn = old.addEventListener.mock.calls[0][1]
			st.tracks = [mkTrack()]
			await vi.advanceTimersByTimeAsync(1000)
			expect(old.removeEventListener).toHaveBeenCalledWith('mute', oldFn)
			expect(st.tracks[0].addEventListener).toHaveBeenCalledTimes(3)
			stopK4stats()
			expect(st.tracks[0].removeEventListener).toHaveBeenCalledTimes(3)
			expect(pc.removeEventListener).toHaveBeenCalledTimes(2)
		})
	})
})

describe('separate inbound sources and audio protection', () => {
	const report = (a, v) => new Map([
		['audio', { type: 'inbound-rtp', kind: 'audio', ssrc: 1, timestamp: 3000, ...a }],
		['video', { type: 'inbound-rtp', kind: 'video', ssrc: 2, timestamp: 3000, ...v }],
	])
	it('computes independent deltas including audio concealment and buffer delay', () => {
		const before = report({ packetsReceived: 100, packetsLost: 2, bytesReceived: 1000, concealedSamples: 100, totalSamplesReceived: 10000, jitterBufferDelay: 1, jitterBufferEmittedCount: 100 }, { packetsReceived: 200, packetsLost: 10, bytesReceived: 2000 })
		const after = report({ packetsReceived: 190, packetsLost: 12, bytesReceived: 2000, concealedSamples: 200, totalSamplesReceived: 11000, jitterBufferDelay: 1.2, jitterBufferEmittedCount: 110, jitter: 0.02 }, { packetsReceived: 300, packetsLost: 10, bytesReceived: 7000 })
		const [audio, video] = inboundSources(before, after)
		expect(audio).toMatchObject({ kind: 'audio', packets: 90, lost: 10, bytes: 1000, loss: 10, concealed: 100, samples: 1000, jitter: 20 })
		expect(audio.delay).toBeCloseTo(20)
		expect(video).toMatchObject({ kind: 'video', packets: 100, lost: 0, bytes: 5000, loss: 0 })
		expect(inboundSources(null, after)[0].loss).toBeNull()
		expect(inboundSources(after, before)[0].packets).toBeNull()
		const replaced = report({ ...after.get('audio'), ssrc: 3 }, {})
		expect(inboundSources(after, replaced)[0].loss).toBeNull()
	})
	it('does not combine isolated bad windows from different RTP sources', () => {
		const bad = { kind: 'audio', packets: 90, bytes: 100, loss: 10, samples: null, concealed: null }
		let state = audioProtection(null, [{ ...bad, key: 'a' }], 0)
		state = audioProtection(state, [{ ...bad, key: 'b' }], 3000)
		state = audioProtection(state, [{ ...bad, key: 'a' }], 6000)
		expect(state.active).toBe(false)
	})

	it('ignores peaks, missing or silent audio, recovers with hysteresis and expires without data', () => {
		const bad = { kind: 'audio', packets: 90, bytes: 100, loss: 10, samples: null, concealed: null }
		const good = { ...bad, loss: 0 }
		let state = audioProtection(null, [bad], 0)
		state = audioProtection(state, [], 3000)
		state = audioProtection(state, [bad], 6000)
		state = audioProtection(state, [bad], 9000)
		expect(state.active).toBe(false)
		state = audioProtection(state, [bad], 12000)
		expect(state.active).toBe(true)
		for (let i = 1; i <= 9; i++) {
			state = audioProtection(state, [good], 12000 + i * 3000)
		}
		expect(state.active).toBe(true)
		state = audioProtection(state, [good], 42000)
		expect(state.active).toBe(false)
		for (let i = 1; i <= 3; i++) {
			state = audioProtection(state, [bad], 72000 + i * 3000)
		}
		expect(state.active).toBe(true)
		state = audioProtection(state, [], state.until)
		expect(state.active).toBe(false)
		expect(audioProtection(null, [{ ...bad, packets: 0, bytes: 0 }], 0).bad).toBe(0)
	})
})
