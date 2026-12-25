/*
 * SPDX-FileCopyrightText: 2023 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { setGuestNickname } from '@nextcloud/auth'
import { t } from '@nextcloud/l10n'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PARTICIPANT } from '../../constants.ts'
import { setGuestUserName } from '../../services/participantsService.js'
import { generateOCSErrorResponse } from '../../test-helpers.js'
import { useActorStore } from '../actor.ts'
import { useGuestNameStore } from '../guestName.ts'

vi.mock('../../services/participantsService', () => ({
	setGuestUserName: vi.fn(),
}))
vi.mock('@nextcloud/auth', () => ({
	getCurrentUser: vi.fn(),
	getGuestNickname: vi.fn(),
	setGuestNickname: vi.fn(),
}))

describe('guestNameStore', () => {
	let store
	let actorStore

	beforeEach(() => {
		setActivePinia(createPinia())
		store = useGuestNameStore()
		actorStore = useActorStore()
	})

	afterEach(() => {
		vi.clearAllMocks()
	})

	test('sets guest name if empty', () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-one',
		}

		// Act
		store.addGuestName(actor1, { noUpdate: true })

		// Assert
		expect(store.getGuestName('token-1', 'actor-id1')).toBe('actor-display-name-one')
		// non-existing token
		expect(store.getGuestName('token-2', 'actor-id1')).toBe('Guest')
		// non-existing actorId
		expect(store.getGuestName('token-1', 'actor-id2')).toBe('Guest')
	})

	test('does not overwrite guest name if not empty', () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-one',
		}
		const actor1Altered = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-another',
		}

		// Act
		store.addGuestName(actor1, { noUpdate: true })
		// attempt overwriting
		store.addGuestName(actor1Altered, { noUpdate: true })

		// Assert
		expect(store.getGuestName('token-1', 'actor-id1')).toBe('actor-display-name-one')
	})

	test('forces overwriting guest name', () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-one',
		}
		const actor1Altered = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-another',
		}

		// Act
		store.addGuestName(actor1, { noUpdate: false })
		// attempt overwriting
		store.addGuestName(actor1Altered, { noUpdate: false })

		// Assert
		expect(store.getGuestName('token-1', 'actor-id1')).toBe('actor-display-name-another')
	})

	test('clear guest name', () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-one',
		}

		const actor1Altered = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: '',
		}

		// Act
		store.addGuestName(actor1, { noUpdate: true })
		store.addGuestName(actor1Altered, { noUpdate: false })

		// Assert
		expect(store.getGuestName('token-1', 'actor-id1')).toBe('Guest')
	})

	test('gets suffix with guest display name', () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'actor-display-name-one',
		}

		store.addGuestName(actor1, { noUpdate: false })

		// Assert
		expect(store.getGuestNameWithGuestSuffix('token-1', 'actor-id1')).toBe('actor-display-name-one (guest)')
	})

	test('does not get suffix for translatable default guest name', () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: t('spreed', 'Guest'),
		}

		store.addGuestName(actor1, { noUpdate: false })

		// Assert
		expect(store.getGuestNameWithGuestSuffix('token-1', 'actor-id1')).toBe('Guest')
	})

	test('stores the display name when guest submits it', async () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: t('spreed', 'Guest'),
		}

		actorStore.setCurrentParticipant({ actorId: 'actor-id1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation(actor1.token)

		const newName = 'actor 1'

		// Mock implementation of setGuestUserName
		setGuestUserName.mockResolvedValue()

		// Act
		await store.submitGuestUsername(actor1.token, newName)

		// Assert
		expect(setGuestUserName).toHaveBeenCalledWith(actor1.token, newName)
		expect(setGuestNickname).toHaveBeenCalledWith(newName)
		expect(store.getGuestName('token-1', 'actor-id1')).toBe('actor 1')
		expect(actorStore.displayName).toBe('actor 1')
	})

	test('resets to previous display name if there is an error in setting the new one', async () => {
		// Arrange
		const actor1 = {
			token: 'token-1',
			actorId: 'actor-id1',
			actorDisplayName: 'old actor 1',
		}
		console.error = vi.fn()

		actorStore.setCurrentParticipant({ actorId: 'actor-id1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.addGuestName(actor1, { noUpdate: false })
		store.joinedGuestConversation(actor1.token)

		const newName = 'actor 1'

		// Mock implementation of setGuestUserName
		const error = generateOCSErrorResponse({ payload: {}, status: 400 })
		setGuestUserName.mockRejectedValue(error)

		// Act
		await store.submitGuestUsername(actor1.token, newName)

		// Assert
		expect(setGuestUserName).toHaveBeenCalledWith(actor1.token, newName)
		expect(actorStore.displayName).toBe(actor1.actorDisplayName)
	})

	test('sends a saved name when the guest joins, even before the form mounts', async () => {
		store.guestUserName = 'Saved name'
		setGuestUserName.mockResolvedValue()
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room-1')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledWith('room-1', 'Saved name'))
		expect(store.getGuestName('room-1', 'guest-1')).toBe('Saved name')
	})

	test('ignores a late form submission from the previous room during join', async () => {
		const version = store.beginGuestJoin('room-2')
		store.guestUserName = 'New room'
		await store.submitGuestUsername('room-1', 'Stale name')
		expect(store.guestUserName).toBe('New room')
		actorStore.setCurrentParticipant({ actorId: 'guest-2', sessionId: 'session-2', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room-2', version)
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledWith('room-2', 'New room'))
	})

	test('defers a name entered before join until the actual guest is identified', async () => {
		setGuestUserName.mockResolvedValue()
		await store.submitGuestUsername('room-1', 'New name')
		expect(setGuestUserName).not.toHaveBeenCalled()
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room-1')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledWith('room-1', 'New name'))
	})

	test('serializes renames so the latest request reaches the server last', async () => {
		let resolveFirst
		setGuestUserName.mockImplementationOnce(() => new Promise((resolve) => {
			resolveFirst = resolve
		}))
		setGuestUserName.mockResolvedValueOnce()
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room-1')
		const first = store.submitGuestUsername('room-1', 'First')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledTimes(1))
		const second = store.submitGuestUsername('room-1', 'Second')
		expect(setGuestUserName).toHaveBeenCalledTimes(1)
		resolveFirst()
		await Promise.all([first, second])
		expect(setGuestUserName).toHaveBeenLastCalledWith('room-1', 'Second')
		expect(setGuestNickname).toHaveBeenCalledTimes(1)
		expect(setGuestNickname).toHaveBeenCalledWith('Second')
	})

	test('does not apply an old room failure to the new guest session', async () => {
		let rejectFirst
		setGuestUserName.mockImplementationOnce(() => new Promise((resolve, reject) => {
			rejectFirst = reject
		}))
		setGuestUserName.mockResolvedValueOnce()
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room-1')
		const first = store.submitGuestUsername('room-1', 'First')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledTimes(1))
		store.clearJoinedConversation()
		actorStore.setCurrentParticipant({ actorId: 'guest-2', sessionId: 'session-2', participantType: PARTICIPANT.TYPE.GUEST })
		store.guestUserName = 'Second'
		store.joinedGuestConversation('room-2')
		rejectFirst(new Error('failed'))
		await first
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenLastCalledWith('room-2', 'Second'))
		expect(actorStore.displayName).toBe('Second')
		expect(store.getGuestName('room-2', 'guest-2')).toBe('Second')
		expect(store.getGuestName('room-2', 'guest-1')).toBe('Guest')
	})

	test('never assigns a name without the matching identified guest session', async () => {
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room-1')
		actorStore.setCurrentParticipant({ actorId: 'guest-2', sessionId: 'session-2', participantType: PARTICIPANT.TYPE.GUEST })
		await store.submitGuestUsername('room-1', 'Name')
		expect(setGuestUserName).not.toHaveBeenCalled()
		expect(store.getGuestName('room-1', 'guest-2')).toBe('Guest')
	})

	test('ignores a stale join response after another join started', async () => {
		store.guestUserName = 'Name'
		const oldVersion = store.clearJoinedConversation()
		const currentVersion = store.clearJoinedConversation()
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('old-room', oldVersion)
		expect(setGuestUserName).not.toHaveBeenCalled()
		store.joinedGuestConversation('new-room', currentVersion)
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledWith('new-room', 'Name'))
	})

	test('resends a name to the new session on rejoin', async () => {
		setGuestUserName.mockResolvedValue()
		store.guestUserName = 'Name'
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledTimes(1))
		store.clearJoinedConversation()
		actorStore.setCurrentParticipant({ actorId: 'guest-2', sessionId: 'session-2', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledTimes(2))
		expect(store.getGuestName('room', 'guest-2')).toBe('Name')
	})

	test('a failed later rename falls back to the last name confirmed by the server', async () => {
		const firstResponse = Promise.withResolvers()
		setGuestUserName.mockReturnValueOnce(firstResponse.promise).mockRejectedValueOnce(new Error('failed'))
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room')
		const first = store.submitGuestUsername('room', 'First')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledTimes(1))
		const second = store.submitGuestUsername('room', 'Second')
		firstResponse.resolve()
		await Promise.all([first, second])
		expect(actorStore.displayName).toBe('First')
		expect(store.getGuestName('room', 'guest-1')).toBe('First')
		expect(setGuestNickname).toHaveBeenLastCalledWith('First')
	})

	test('an in-flight save cannot overwrite a name currently being typed', async () => {
		const response = Promise.withResolvers()
		setGuestUserName.mockReturnValueOnce(response.promise)
		actorStore.setCurrentParticipant({ actorId: 'guest-1', sessionId: 'session-1', participantType: PARTICIPANT.TYPE.GUEST })
		store.joinedGuestConversation('room')
		const first = store.submitGuestUsername('room', 'First')
		await vi.waitFor(() => expect(setGuestUserName).toHaveBeenCalledTimes(1))
		store.guestUserName = 'New draft'
		response.resolve()
		await first
		expect(store.guestUserName).toBe('New draft')
		expect(setGuestNickname).not.toHaveBeenCalled()
	})
})
