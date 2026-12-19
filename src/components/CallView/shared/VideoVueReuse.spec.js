/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { markRaw, reactive } from 'vue'
import { createStore } from 'vuex'
import VideoVue from './VideoVue.vue'
import storeConfig from '../../../store/storeConfig.js'

vi.mock('../../../utils/attachmediastream.js', () => ({
	default: (stream, el) => {
		el.srcObject = stream
	},
}))

class StreamMock extends EventTarget {
	constructor(tracks = []) {
		super()
		this.tracks = [...tracks]
	}

	getVideoTracks() {
		return this.tracks.filter((track) => track.kind === 'video')
	}

	change(type, track) {
		this.tracks = type === 'addtrack' ? [...this.tracks, track] : this.tracks.filter((item) => item !== track)
		const event = new Event(type)
		Object.defineProperty(event, 'track', { value: track })
		this.dispatchEvent(event)
	}
}

// ket4tec: звуковая дорожка воспроизводится отдельно от видеоплитки.
describe('VideoVue.vue: входящий видеопоток', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		vi.stubGlobal('MediaStream', StreamMock)
	})
	afterEach(() => vi.unstubAllGlobals())

	const person = (id, stream) => reactive({ attributes: { peerId: id, nextcloudSessionId: 's' + id, videoAvailable: true, stream: stream && markRaw(stream), name: id, connectionState: 'completed' } })
	const shared = () => ({ promoted: false, screenVisible: false, remoteVideoBlocker: { increaseVisibleCounter: vi.fn(), decreaseVisibleCounter: vi.fn(), isVideoEnabled: () => true } })
	const setup = (model, sharedData = shared()) => mount(VideoVue, {
		global: { plugins: [createStore(storeConfig)], stubs: { NcButton: true, NcAvatar: true, VideoBottomBar: true } },
		props: { model, sharedData, token: 'T', isGrid: true, isBig: true },
	})
	const track = (kind) => ({ kind, stop: vi.fn(), clone: vi.fn() })

	test('прикрепляет только видео и следит за заменой дорожек в том же источнике', () => {
		const audio = track('audio')
		const video1 = track('video')
		const video2 = track('video')
		const source = new StreamMock([audio, video1])
		const wrapper = setup(person('a', source))
		const video = wrapper.find('video').element
		const initial = video.srcObject
		expect(initial).not.toBe(source)
		expect(initial.tracks).toEqual([video1])
		source.change('addtrack', track('audio'))
		expect(video.srcObject).toBe(initial)
		source.change('removetrack', video1)
		expect(video.srcObject.tracks).toEqual([])
		source.change('addtrack', video2)
		expect(video.srcObject.tracks).toEqual([video2])
		expect(video1.stop).not.toHaveBeenCalled()
		expect(video1.clone).not.toHaveBeenCalled()
		wrapper.unmount()
	})

	test('исчезновение потока сохраняет кадр, смена участника без потока убирает его', async () => {
		const source = new StreamMock([track('video')])
		const a = person('a', source)
		const sa = shared()
		const sb = shared()
		const wrapper = setup(a, sa)
		const video = wrapper.find('video').element
		const initial = video.srcObject
		a.attributes.stream = null
		await wrapper.vm.$nextTick()
		expect(video.srcObject).toBe(initial)
		source.change('addtrack', track('video'))
		expect(video.srcObject).toBe(initial)
		await wrapper.setProps({ model: person('b', null), sharedData: sb })
		expect(video.srcObject ?? null).toBeNull()
		expect(sa.remoteVideoBlocker.decreaseVisibleCounter).toHaveBeenCalled()
		expect(sb.remoteVideoBlocker.increaseVisibleCounter).toHaveBeenCalled()
		wrapper.unmount()
	})

	test('смена участника запускает swap и отсоединяет старый источник; unmount отсоединяет новый', async () => {
		const sourceA = new StreamMock([track('video')])
		const sourceB = new StreamMock([track('video')])
		const removeA = vi.spyOn(sourceA, 'removeEventListener')
		const removeB = vi.spyOn(sourceB, 'removeEventListener')
		const wrapper = setup(person('a', sourceA))
		const swap = vi.spyOn(wrapper.vm.fade, 'swap')
		const video = wrapper.find('video').element
		await wrapper.setProps({ model: person('b', sourceB), sharedData: shared() })
		expect(swap).toHaveBeenCalledOnce()
		expect(video.srcObject.tracks).toEqual(sourceB.getVideoTracks())
		expect(removeA).toHaveBeenCalledTimes(2)
		const current = video.srcObject
		sourceA.change('addtrack', track('video'))
		expect(video.srcObject).toBe(current)
		wrapper.unmount()
		expect(removeB).toHaveBeenCalledTimes(2)
	})
})
