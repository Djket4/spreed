import { shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import NcAvatar from '@nextcloud/vue/components/NcAvatar'
import AvatarWrapper, { k4plainAvatar } from './AvatarWrapper.vue'

beforeEach(() => {
	vi.useFakeTimers()
	vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ headers: { get: () => '0' } })))
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

test('Б5: ответ о картинке перепроверяется после TTL, не живёт до перезагрузки', async () => {
	expect(k4plainAvatar('u1')).toBe(false) // первый вызов: ещё не знаем
	await vi.advanceTimersByTimeAsync(0)
	expect(k4plainAvatar('u1')).toBe(true) // знаем: своей картинки нет
	expect(fetch).toHaveBeenCalledTimes(1) // в пределах TTL без нового запроса
	global.fetch = vi.fn(() => Promise.resolve({ headers: { get: () => null } })) // пользователь загрузил картинку
	vi.advanceTimersByTime(5 * 60 * 1000 + 1)
	k4plainAvatar('u1')
	await vi.advanceTimersByTimeAsync(0)
	expect(fetch).toHaveBeenCalledTimes(1)
	expect(k4plainAvatar('u1')).toBe(false)
})

test('Б5: the participant list updates a mounted tile without a separate avatar probe', async () => {
	const tile = shallowMount(AvatarWrapper, {
		props: { id: 'alice', name: 'Alice Ray', generatedAvatar: true, avatarVersion: '1' },
	})
	expect(tile.attributes('data-k4ini')).toBe('AR')
	expect(tile.findComponent(NcAvatar).props('isNoUser')).toBe(false)
	await tile.setProps({ generatedAvatar: false, avatarVersion: '2' })
	expect(tile.attributes('data-k4ini')).toBeUndefined()
	expect(tile.findComponent(NcAvatar).props('version')).toBe('2')
	await tile.setProps({ generatedAvatar: true, avatarVersion: '3' })
	expect(tile.attributes('data-k4ini')).toBe('AR')
	expect(fetch).not.toHaveBeenCalled()
	tile.unmount()
})
