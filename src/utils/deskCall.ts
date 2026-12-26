/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Consume the one-shot handoff written by the Desk in this tab.
 * A copied URL, reload or account switch must never join a call.
 *
 * @param token Conversation requested by the router
 * @param userId Logged-in user
 */
export function consumeDeskCall(token: string, userId: string | null): boolean {
	try {
		const key = 'k7:desk-call'
		const raw = sessionStorage.getItem(key)
		sessionStorage.removeItem(key)
		if (!raw || !userId || !token) {
			return false
		}
		const intent = JSON.parse(raw)
		const age = Date.now() - intent.at
		return intent.token === token && intent.uid === userId && age >= 0 && age < 60000
	} catch {
		return false
	}
}
