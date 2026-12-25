/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { beforeEach, expect, test, vi } from 'vitest'

const create = vi.hoisted(() => vi.fn())
vi.mock('@mediapipe/tasks-vision', () => ({ FaceDetector: { createFromOptions: create } }))
vi.mock('../effects/virtual-background/VideoStreamBackgroundEffect.js', () => ({ getWasmFileset: () => Promise.resolve({}) }))

beforeEach(() => {
	vi.resetModules()
	create.mockReset()
})

test('activeTexture при загрузке: одна попытка CPU для preview и звонка', async () => {
	const detector = {}
	create.mockRejectedValueOnce(new TypeError('activeTexture')).mockResolvedValueOnce(detector)
	const { getDetector } = await import('./FaceFrame.js')
	const [preview, call] = await Promise.all([getDetector(), getDetector()])
	expect(preview).toBe(detector)
	expect(call).toBe(detector)
	expect(create).toHaveBeenCalledTimes(2)
	expect(create.mock.calls[1][1].baseOptions.delegate).toBe('CPU')
})

test('другая ошибка загрузки не запускает повтор', async () => {
	create.mockRejectedValue(new Error('model missing'))
	const { getDetector } = await import('./FaceFrame.js')
	await expect(getDetector()).rejects.toThrow('model missing')
	expect(create).toHaveBeenCalledTimes(1)
})

test('activeTexture при обработке кадра: одна попытка CPU, затем безопасная остановка слежения', async () => {
	const cpu = { close: vi.fn(), detectForVideo: () => {
		throw new TypeError('activeTexture')
	} }
	create.mockResolvedValue(cpu)
	const { default: FaceFrame } = await import('./FaceFrame.js')
	const ff = new FaceFrame('call')
	const d = {
		video: { videoWidth: 640, videoHeight: 480 },
		detector: { detectForVideo: () => {
			throw new TypeError('activeTexture')
		} },
		nextDetectAt: 0,
		fullCanvas: { width: 320, height: 240, getContext: () => ({ drawImage() {} }) },
		win: { cx: 0.5, cy: 0.5, zoom: 1 },
	}
	ff._maybeDetect(d, 1)
	await vi.waitFor(() => expect(d.detector).toBe(cpu))
	expect(create).toHaveBeenCalledTimes(1)
	expect(create.mock.calls[0][1].baseOptions.delegate).toBe('CPU')
	const fallback = vi.spyOn(ff, '_fallback').mockImplementation(() => {})
	ff._maybeDetect(d, 2)
	expect(fallback).toHaveBeenCalledWith(d, 'detector', expect.stringContaining('activeTexture'))
	expect(create).toHaveBeenCalledTimes(1)
	ff.destroy()
})

test('завершившийся после остановки CPU детектор закрывается', async () => {
	let resolve
	create.mockReturnValue(new Promise((done) => {
		resolve = done
	}))
	const { default: FaceFrame } = await import('./FaceFrame.js')
	const ff = new FaceFrame()
	const d = {
		video: { videoWidth: 640, videoHeight: 480 },
		detector: { detectForVideo: () => {
			throw new TypeError('activeTexture')
		} },
		nextDetectAt: 0,
		fullCanvas: { width: 320, height: 240, getContext: () => ({ drawImage() {} }) },
	}
	ff._maybeDetect(d, 1)
	await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
	d.stopped = true
	const cpu = { close: vi.fn() }
	resolve(cpu)
	await vi.waitFor(() => expect(cpu.close).toHaveBeenCalledTimes(1))
	ff.destroy()
})

test('остановка закрывает частный CPU детектор, общий не закрывает', async () => {
	const { default: FaceFrame } = await import('./FaceFrame.js')
	const ff = new FaceFrame()
	const shared = { close: vi.fn() }
	const cpu = { close: vi.fn() }
	ff._digital = { detector: shared, privateDetector: cpu, video: { remove: vi.fn() }, canvas: { remove: vi.fn() } }
	ff._stopDigital()
	expect(cpu.close).toHaveBeenCalledTimes(1)
	expect(shared.close).not.toHaveBeenCalled()
	ff.destroy()
})
