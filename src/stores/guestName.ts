/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { getGuestNickname, setGuestNickname } from '@nextcloud/auth'
import { showError } from '@nextcloud/dialogs'
import { t } from '@nextcloud/l10n'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { setGuestUserName } from '../services/participantsService.js'
import { useActorStore } from './actor.ts'

type AddGuestNamePayload = { token: string, actorId: string, actorDisplayName: string }

export const useGuestNameStore = defineStore('guestName', () => {
	const LOCALIZED_GUEST = t('spreed', 'Guest')

	/** A map of guest names per conversation token and actorId */
	const guestNames = ref<Record<string, Record<string, string>>>({})

	/** An own display name of a current guest-user */
	const guestUserName = ref(getGuestNickname() || '')

	// This marker is set only after join has returned the current participant.
	const joinedConversation = ref<{ token: string, actorId: string, sessionId: string, confirmedName: string, confirmedSaved: boolean } | null>(null)
	let writeQueue = Promise.resolve()
	let revision = 0
	let joinVersion = 0
	let pendingJoinToken: string | null = null

	/**
	 * Gets the participant display name
	 *
	 * @param token the conversation's token
	 * @param actorId the participant actorId
	 */
	function getGuestName(token: string, actorId: string): string {
		return guestNames.value[token]?.[actorId] ?? LOCALIZED_GUEST
	}

	/**
	 * Gets the participant display name with suffix
	 * if the display name is not default, gets localized 'Guest'
	 *
	 * @param token the conversation's token
	 * @param actorId the participant actorId
	 */
	function getGuestNameWithGuestSuffix(token: string, actorId: string): string {
		const guest = getGuestName(token, actorId)
		if (guest === LOCALIZED_GUEST) {
			return guest
		}
		return t('spreed', '{guest} (guest)', { guest })
	}

	/**
	 * Adds a guest name to the store
	 *
	 * @param payload the wrapping object
	 * @param payload.token the token of the conversation
	 * @param payload.actorId the guest id
	 * @param payload.actorDisplayName the display name to set
	 * @param options options
	 * @param options.noUpdate Override the display name or set it, if it is empty
	 */
	function addGuestName({ token, actorId, actorDisplayName }: AddGuestNamePayload, { noUpdate }: { noUpdate: boolean }) {
		if (!guestNames.value[token]) {
			guestNames.value[token] = {}
		}
		if (!guestNames.value[token][actorId] || actorDisplayName === '') {
			guestNames.value[token][actorId] = LOCALIZED_GUEST
		} else if (noUpdate) {
			return
		}

		if (actorDisplayName) {
			guestNames.value[token][actorId] = actorDisplayName
		}
	}

	/**
	 * Record the actual joined guest session, then send any name entered earlier.
	 *
	 * @param token conversation token
	 * @param version generation of the corresponding join request
	 */
	function joinedGuestConversation(token: string, version = joinVersion) {
		if (version !== joinVersion) {
			return
		}
		pendingJoinToken = null
		const actor = useActorStore()
		if (!actor.isActorGuest || !actor.actorId || !actor.sessionId) {
			joinedConversation.value = null
			return
		}
		joinedConversation.value = {
			token,
			actorId: actor.actorId,
			sessionId: actor.sessionId,
			confirmedName: getGuestName(token, actor.actorId),
			confirmedSaved: false,
		}
		if (guestUserName.value) {
			void submitGuestUsername(token, guestUserName.value)
		}
	}

	/** Invalidate a session as soon as a join or leave begins. */
	function clearJoinedConversation() {
		joinedConversation.value = null
		pendingJoinToken = null
		revision++
		return ++joinVersion
	}

	/**
	 * Start tracking a join and invalidate any previous guest session.
	 *
	 * @param token conversation token
	 */
	function beginGuestJoin(token: string) {
		const version = clearJoinedConversation()
		pendingJoinToken = token
		return version
	}

	/**
	 * Stop tracking a joined or pending conversation when it is left.
	 *
	 * @param token conversation token
	 */
	function leaveGuestConversation(token: string) {
		if (joinedConversation.value?.token === token || pendingJoinToken === token) {
			clearJoinedConversation()
		}
	}

	/**
	 * Check a join response before it can replace the current guest identity.
	 *
	 * @param version generation of the join request
	 */
	function isCurrentGuestJoin(version: number) {
		return version === joinVersion
	}

	/**
	 * Submit a name only for the identified guest session. Requests are serialized
	 * so a slow earlier rename cannot overwrite a later one on the server.
	 *
	 * @param token conversation token
	 * @param name guest display name
	 */
	async function submitGuestUsername(token: string, name: string) {
		if (!name.trim()) {
			return
		}
		const joined = joinedConversation.value
		if ((joined && joined.token !== token) || (pendingJoinToken && pendingJoinToken !== token)) {
			return
		}
		const actor = useActorStore()
		if (joined && (!actor.isActorGuest || joined.actorId !== actor.actorId || joined.sessionId !== actor.sessionId)) {
			return
		}
		guestUserName.value = name
		if (!joined) {
			return
		}
		const requestRevision = ++revision
		actor.setDisplayName(name)
		addGuestName({ token, actorId: joined.actorId, actorDisplayName: name }, { noUpdate: false })

		const isCurrent = () => joinedConversation.value === joined
			&& actor.actorId === joined.actorId && actor.sessionId === joined.sessionId
		const write = async () => {
			if (!isCurrent() || requestRevision !== revision) {
				return
			}
			try {
				await setGuestUserName(token, name)
				if (isCurrent()) {
					joined.confirmedName = name
					joined.confirmedSaved = true
					if (requestRevision === revision && guestUserName.value === name) {
						setGuestNickname(name)
					}
				}
			} catch {
				if (isCurrent() && requestRevision === revision) {
					actor.setDisplayName(joined.confirmedName)
					addGuestName({ token, actorId: joined.actorId, actorDisplayName: joined.confirmedName }, { noUpdate: false })
					if (joined.confirmedSaved) {
						setGuestNickname(joined.confirmedName)
					}
					showError(t('spreed', 'Не удалось сохранить имя'))
				}
				// Do not log request errors: they can contain the submitted name.
			}
		}
		writeQueue = writeQueue.then(write)
		await writeQueue
	}

	return {
		guestUserName,
		joinedConversation,
		joinedGuestConversation,
		clearJoinedConversation,
		beginGuestJoin,
		leaveGuestConversation,
		isCurrentGuestJoin,

		getGuestName,
		getGuestNameWithGuestSuffix,
		addGuestName,
		submitGuestUsername,
	}
})
