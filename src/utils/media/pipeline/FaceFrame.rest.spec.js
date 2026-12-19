/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, test, vi } from 'vitest'
import FaceFrame, { stableDetectionInterval } from './FaceFrame.js'

vi.mock('../../browserCheck.ts', () => ({ isIOS: true }))
vi.mock('@nextcloud/dialogs', () => ({ showWarning: vi.fn() }))
vi.mock('@mediapipe/tasks-vision', () => ({}))
vi.mock('../../calllog.js', () => ({ calllog: vi.fn() }))
vi.mock('../effects/virtual-background/VideoStreamBackgroundEffect.js', () => ({ getWasmFileset: vi.fn() }))
const face = { x: 0.4, y: 0.3, w: 0.2, h: 0.2 }
function settle(d) {
	for (let t = 0; t <= 1000; t += 125) {
		stableDetectionInterval(d, [face], t, true)
	}
}

describe('iPhone stable detection cadence', () => {
	test('requires a full second and consecutive hits, resets on loss and multiple faces', () => {
		const d = {}
		for (let t = 0; t < 1000; t += 125) {
			expect(stableDetectionInterval(d, [face], t, true)).toBe(125)
		}
		expect(stableDetectionInterval(d, [face], 1000, true)).toBe(250)
		expect(stableDetectionInterval(d, [], 1250, true)).toBe(125)
		expect(stableDetectionInterval(d, [face], 1375, true)).toBe(125)
		expect(stableDetectionInterval(d, [face, face], 1500, true)).toBe(125)
	})
	test('fixed anchor catches slow drift, size change, long gaps, and disabled platform', () => {
		const d = {}
		settle(d)
		expect(stableDetectionInterval(d, [{ ...face, x: face.x + 0.01 }], 1250, true)).toBe(250)
		expect(stableDetectionInterval(d, [{ ...face, x: face.x + 0.021 }], 1500, true)).toBe(125)
		settle(d)
		expect(stableDetectionInterval(d, [{ ...face, w: face.w * 1.11 }], 1125, true)).toBe(125)
		settle(d)
		expect(stableDetectionInterval(d, [face], 1400, true)).toBe(125)
		settle(d)
		expect(stableDetectionInterval(d, [face], 1125, false)).toBe(125)
	})
	test('actual scheduler changes only for iPhone, resumes at ordinary cadence after movement', () => {
		const ff = new FaceFrame('call')
		const d = { video: { videoWidth: 1200, videoHeight: 1920 }, detector: {}, nextDetectAt: 0, nextTileAt: 0, noFace: false, placed: true, durs: [], detCount: 0 }
		vi.spyOn(ff, '_detectCanvas').mockReturnValue({ width: 200, height: 320, getContext: () => ({ drawImage() {} }) })
		let current = [face]
		vi.spyOn(ff, '_detectBoxes').mockImplementation(() => current)
		vi.stubGlobal('navigator', { userAgent: 'iPhone' })
		for (let t = 0; t <= 1000; t += 125) {
			ff._maybeDetect(d, t)
		}
		expect(d.nextDetectAt).toBe(1250)
		d.video.videoWidth = 1920
		d.video.videoHeight = 1200
		ff._maybeDetect(d, 1100)
		expect(d.nextDetectAt).toBe(1225)
		expect(d.detectRest.hits).toBe(1)
		Object.defineProperty(window, 'orientation', { configurable: true, value: 180 })
		ff._maybeDetect(d, 1150)
		expect(d.nextDetectAt).toBe(1275)
		delete window.orientation
		d.nextDetectAt = 1250
		current = [{ ...face, x: 0.45 }]
		ff._maybeDetect(d, 1250)
		expect(d.nextDetectAt).toBe(1375)
		d.detectRest = null
		d.nextDetectAt = 2000
		vi.stubGlobal('navigator', { userAgent: 'Android' })
		for (let t = 2000; t <= 4000; t += 125) {
			ff._maybeDetect(d, t)
		}
		expect(d.nextDetectAt).toBe(4125)
		d.eased = true
		d.nextDetectAt = 5000
		ff._maybeDetect(d, 5000)
		expect(d.nextDetectAt).toBe(5250)
		d.frozen = true
		ff._maybeDetect(d, 5250)
		expect(d.nextDetectAt).toBe(5250)
		vi.unstubAllGlobals()
		ff.destroy()
	})
})
