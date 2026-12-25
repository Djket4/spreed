/*
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import SetGuestUsername from './SetGuestUsername.vue'
import { PARTICIPANT } from '../constants.ts'
import { setGuestUserName } from '../services/participantsService.js'
import { useActorStore } from '../stores/actor.ts'
import { useGuestNameStore } from '../stores/guestName.ts'

vi.mock('../composables/useGetToken.ts', () => ({ useGetToken: () => ref('room-1') }))
vi.mock('../services/participantsService.js', () => ({ setGuestUserName: vi.fn().mockResolvedValue() }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: vi.fn(), getGuestNickname: vi.fn(), setGuestNickname: vi.fn() }))
vi.mock('@nextcloud/event-bus', () => ({ subscribe: vi.fn(), unsubscribe: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ generateUrl: () => '/login' }))

describe('SetGuestUsername', () => {
	beforeEach(() => {
		setActivePinia(createPinia())
	})

	afterEach(() => {
		vi.clearAllMocks()
	})

	test('late mount shows the saved name and a rename is sent on unmount', async () => {
		const actor = useActorStore()
		const guestNames = useGuestNameStore()
		guestNames.guestUserName = 'Saved name'
		actor.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		guestNames.joinedGuestConversation('room-1')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledWith('room-1', 'Saved name'))

		const wrapper = shallowMount(SetGuestUsername, { props: { compact: true } })
		const field = wrapper.findComponent({ name: 'NcTextField' })
		expect(field.props('modelValue')).toBe('Saved name')
		field.vm.$emit('update:modelValue', 'Renamed')
		await nextTick()
		wrapper.unmount()
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenLastCalledWith('room-1', 'Renamed'))
	})
})
