/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { getCurrentUser } from '@nextcloud/auth'
import axios, { isCancel } from '@nextcloud/axios'
import {
	showError,
	showWarning,
	TOAST_PERMANENT_TIMEOUT,
} from '@nextcloud/dialogs'
import { t } from '@nextcloud/l10n'
import {
	generateOcsUrl,
} from '@nextcloud/router'
import { k4net, mediaFlow } from '../components/CallView/shared/k4peer.js' // ket4tec (NAS_CLOUD#195 п.7)
import { PARTICIPANT, SIGNALING } from '../constants.ts'
import { hasTalkFeature } from '../services/CapabilitiesManager.ts'
import { EventBus } from '../services/EventBus.ts'
import { rejoinConversation } from '../services/participantsService.js'
import { pullSignalingMessages } from '../services/signalingService.js'
import store from '../store/index.js'
import { useActorStore } from '../stores/actor.ts'
import pinia from '../stores/pinia.ts'
import { calllog, calllogSession } from './calllog.js'
import CancelableRequest from './CancelableRequest.ts'
import Encryption from './e2ee/encryption.js'
import { convertToUnix } from './formattedTime.ts'
import { k4log } from './k4log.js'
import { k4stats } from './k4stats.js'
import { messagePleaseTryToReload } from './talkDesktopUtils.ts'

const actorStore = useActorStore(pinia)

// Bound the explicit leave path to four seconds after the media leave hook.
export const K4_CALL_LEAVE_JOIN_WAIT_MS = 2000
export const K4_CALL_LEAVE_DELETE_TIMEOUT_MS = 2000

/**
 * @param {Promise} request The request or requests being awaited
 * @param {number} milliseconds Maximum wait
 * @param {Function} onTimeout Cancels the outstanding transport
 * @return {Promise} The response or a timeout error
 */
function withCallRequestTimeout(request, milliseconds, onTimeout) {
	let timer
	const deadline = new Promise((resolve, reject) => {
		timer = window.setTimeout(() => {
			const error = new DOMException('Call request timed out', 'TimeoutError')
			reject(error)
			onTimeout(error)
		}, milliseconds)
	})
	return Promise.race([request, deadline]).finally(() => window.clearTimeout(timer))
}

const Signaling = {
	Base: {},
	Internal: {},
	Standalone: {},

	/**
	 * Creates a connection to the signaling server
	 *
	 * @param {object} settings The signaling settings
	 * @return {Standalone|Internal}
	 */
	createConnection(settings) {
		if (!settings) {
			console.error('Signaling settings are not given')
		}

		if (settings.signalingMode !== SIGNALING.MODE.INTERNAL) {
			return new Signaling.Standalone(settings, settings.server)
		} else {
			return new Signaling.Internal(settings)
		}
	},
}

/**
 * @param {object} settings The signaling settings
 */
function Base(settings) {
	this.settings = settings
	this.sessionId = ''
	this.currentRoomToken = null
	this.currentCallToken = null
	clearTimeout(this._k4KeepaliveTimer)
	this.currentCallFlags = null
	this.callFlagsGeneration = 0
	this.currentCallSilent = null
	this.currentCallSilentFor = []
	this.currentCallRecordingConsent = null
	this.pendingCallJoins = new Set()
	this.pendingCallLeaves = new Map()
	this.nextcloudSessionId = null
	this.handlers = {}
	this.features = {}
	this._sendVideoIfAvailable = true
	this.signalingConnectionTimeout = null
	this.signalingConnectionWarning = null
	this.signalingConnectionError = null
}

Signaling.Base = Base
Signaling.Base.prototype.on = function(ev, handler) {
	if (!Object.hasOwn(this.handlers, ev)) {
		this.handlers[ev] = [handler]
	} else {
		this.handlers[ev].push(handler)
	}

	let servers = []
	switch (ev) {
		case 'stunservers':
		case 'turnservers':
			servers = this.settings[ev] || []
			if (servers.length) {
				handler(servers)
			}
			break
	}
}

Signaling.Base.prototype.off = function(ev, handler) {
	if (!Object.hasOwn(this.handlers, ev)) {
		return
	}

	let pos = this.handlers[ev].indexOf(handler)
	while (pos !== -1) {
		this.handlers[ev].splice(pos, 1)
		pos = this.handlers[ev].indexOf(handler)
	}
}

Signaling.Base.prototype._trigger = function(ev, args) {
	let handlers = this.handlers[ev]

	if (handlers) {
		handlers = handlers.slice(0)
		for (let i = 0, len = handlers.length; i < len; i++) {
			const handler = handlers[i]
			handler.apply(handler, args)
		}
	}

	// Convert webrtc event names to kebab-case for "vue/custom-event-name-casing"
	const kebabCase = (string) => string
		.replace(/([a-z])([A-Z])/g, '$1-$2')
		.replace(/[\s_]+/g, '-')
		.toLowerCase()
	EventBus.emit('signaling-' + kebabCase(ev), args)
}

Signaling.Base.prototype.setSettings = function(settings) {
	if (!settings) {
		// Signaling object is expected to always have a settings object
		return
	}

	this.settings = settings
	this._trigger('settingsUpdated', [settings])

	if (this._pendingUpdateSettingsPromise) {
		this._pendingUpdateSettingsPromise.resolve()
		delete this._pendingUpdateSettingsPromise
	}
}

Signaling.Base.prototype.getSessionId = function() {
	return this.sessionId
}

Signaling.Base.prototype.getCurrentCallFlags = function() {
	return this.currentCallFlags
}

Signaling.Base.prototype._resetCurrentCallParameters = function() {
	this.callFlagsGeneration++
	this.currentCallToken = null
	this.currentCallFlags = null
	this.currentCallSilent = null
	this.currentCallSilentFor = []
	this.currentCallRecordingConsent = null
}

Signaling.Base.prototype.disconnect = function() {
	this.sessionId = ''
	this._trigger('sessionId', [this.sessionId])
	this._resetCurrentCallParameters()
}

Signaling.Base.prototype.hasFeature = function(feature) {
	return this.features && this.features[feature]
}

Signaling.Base.prototype.emit = function(ev, data) {
	switch (ev) {
		case 'joinRoom':
			this.joinRoom(data)
			break
		case 'joinCall':
			this.joinCall(data, arguments[2])
			break
		case 'leaveRoom':
			this.leaveCurrentRoom()
			break
		case 'leaveCall':
			this.leaveCurrentCall()
			break
		case 'message':
			this.sendCallMessage(data)
			break
	}
}

Signaling.Base.prototype.leaveCurrentRoom = function() {
	if (this.currentRoomToken) {
		this.leaveRoom(this.currentRoomToken)
		this.currentRoomToken = null
		this.nextcloudSessionId = null
	}
}

Signaling.Base.prototype.updateCurrentCallFlags = function(flags) {
	return new Promise((resolve, reject) => {
		if (this.currentCallToken) {
			this.updateCallFlags(this.currentCallToken, flags)
				.then(() => {
					resolve()
				})
				.catch((reason) => {
					reject(reason)
				})
		} else {
			resolve()
		}
	})
}

Signaling.Base.prototype.leaveCurrentCall = function() {
	return this.currentCallToken ? this.leaveCall(this.currentCallToken) : Promise.resolve()
}

Signaling.Base.prototype._rejoinCall = function() {
	// The join path reports failures. Cancellation on explicit leave is expected.
	void this.joinCall(this.currentCallToken, this.currentCallFlags, this.currentCallSilent, this.currentCallRecordingConsent, this.currentCallSilentFor).catch(() => {})
}

Signaling.Base.prototype._setRoomSession = function(token, sessionId, rejoinFromSessionId) {
	const pendingLeave = this.pendingCallLeaves.get(token)
	if (rejoinFromSessionId && this.currentRoomToken === token && this.nextcloudSessionId === rejoinFromSessionId
		&& pendingLeave?.sessionId === rejoinFromSessionId) {
		// Call requests resolve the Talk session on the server when they are handled.
		// The same leave must cover the session created by this automatic rejoin.
		pendingLeave.sessionId = sessionId
	}
	this.currentRoomToken = token
	this.nextcloudSessionId = sessionId
}

Signaling.Base.prototype.joinRoom = function(token, sessionId, rejoinFromSessionId) {
	return new Promise((resolve, reject) => {
		console.debug('Joined')
		this._setRoomSession(token, sessionId, rejoinFromSessionId)
		this._trigger('joinRoom', [token])
		resolve()
		if (this.currentCallToken === token) {
			// We were in this call before, join again.
			this._rejoinCall()
		} else {
			this._resetCurrentCallParameters()
		}
		this._joinRoomSuccess(token, sessionId)
	})
}

Signaling.Base.prototype._leaveRoomSuccess = function(/* token */) {
	// Override in subclasses if necessary.
}

Signaling.Base.prototype.leaveRoom = function(token) {
	this.leaveCurrentCall()
		.then(() => {
			this._trigger('leaveRoom', [token])
			this._doLeaveRoom(token)

			return new Promise((resolve, reject) => {
				this._leaveRoomSuccess(token)
				resolve()
				// We left the current room.
				if (token === this.currentRoomToken) {
					this.currentRoomToken = null
					this.nextcloudSessionId = null
				}
			})
		})
}

Signaling.Base.prototype.getSendVideoIfAvailable = function() {
	return this._sendVideoIfAvailable
}

Signaling.Base.prototype.setSendVideoIfAvailable = function(sendVideoIfAvailable) {
	this._sendVideoIfAvailable = sendVideoIfAvailable
}

Signaling.Base.prototype._joinCallSuccess = function(/* token */) {
	// Override in subclasses if necessary.
}

Signaling.Base.prototype.joinCall = async function(token, flags, silent, recordingConsent, silentFor) {
	const controller = new AbortController()
	const pendingJoin = { token, controller, request: null, cancellation: null }
	this.pendingCallJoins.add(pendingJoin)
	try {
		const pendingLeave = this.pendingCallLeaves.get(token)
		if (pendingLeave) {
			// A new intentional join must follow the earlier explicit leave.
			await Promise.allSettled([pendingLeave.promise])
		}
		if (pendingJoin.cancellation) {
			throw pendingJoin.cancellation
		}
		this._trigger('beforeJoinCall', [token])
		if (pendingJoin.cancellation) {
			throw pendingJoin.cancellation
		}
		pendingJoin.request = axios.post(generateOcsUrl('apps/spreed/api/v4/call/{token}', { token }), {
			flags,
			silent,
			recordingConsent,
			silentFor,
		}, { signal: controller.signal })
		await pendingJoin.request
		if (pendingJoin.cancellation) {
			throw pendingJoin.cancellation
		}
		this.currentCallToken = token
		if (this.socket && this._k4ScheduleKeepalive) {
			clearTimeout(this._k4KeepaliveTimer)
			this._k4ScheduleKeepalive(this.socket)
		}
		this.callFlagsGeneration++
		this.currentCallFlags = flags
		this.currentCallSilent = silent
		this.currentCallRecordingConsent = recordingConsent
		this.currentCallSilentFor = silentFor
		this._trigger('joinCall', [token, flags])
		this._joinCallSuccess(token)
	} catch (error) {
		if (pendingJoin.cancellation) {
			throw pendingJoin.cancellation
		}
		console.error('Connection failed, reason: ', error)
		this._trigger('joinCallFailed', [token, error.response?.data?.ocs])
		throw new Error(undefined, { cause: error })
	} finally {
		this.pendingCallJoins.delete(pendingJoin)
	}
}

Signaling.Base.prototype._leaveCallSuccess = function(/* token */) {
	// Override in subclasses if necessary.
}

Signaling.Base.prototype.updateCallFlags = function(token, flags) {
	return new Promise((resolve, reject) => {
		if (!token) {
			reject(new Error())
			return
		}

		const sessionId = this.nextcloudSessionId
		const generation = this.callFlagsGeneration
		axios.put(generateOcsUrl('apps/spreed/api/v4/call/{token}', { token }), {
			flags,
		}, { timeout: 5000 })
			.then(function() {
				if (this.currentCallToken !== token || this.nextcloudSessionId !== sessionId || this.callFlagsGeneration !== generation) {
					resolve()
					return
				}
				this.currentCallFlags = flags
				this._trigger('updateCallFlags', [token, flags])
				resolve()
			}.bind(this))
			.catch(function() {
				reject(new Error())
			})
	})
}

Signaling.Base.prototype.leaveCall = function(token, keepToken, all = false) {
	if (!token) {
		return Promise.reject(new Error())
	}

	const requestLeave = (options) => axios.delete(generateOcsUrl('apps/spreed/api/v4/call/{token}', { token }), {
		data: { all },
		...options,
	})
	const finishLeave = async (request, ownsLocalLeave) => {
		try {
			await request()
		} catch (error) {
			throw new Error(undefined, { cause: error })
		} finally {
			if (ownsLocalLeave()) {
				this._trigger('leaveCall', [token, keepToken])
			}
		}
		if (ownsLocalLeave()) {
			this._leaveCallSuccess(token)
		}
	}
	if (keepToken) {
		this._trigger('beforeLeaveCall', [token, keepToken])
		return finishLeave(requestLeave, () => true)
	}

	const pendingLeave = { sessionId: this.nextcloudSessionId, promise: null }
	const pendingJoins = this._cancelPendingCallJoins(token)
	const pendingRequests = pendingJoins.map(({ request }) => request)
	const previousLeave = this.pendingCallLeaves.get(token)
	if (previousLeave) {
		pendingRequests.push(previousLeave.promise)
	}
	if (token === this.currentCallToken) {
		this._resetCurrentCallParameters()
	}
	const ownsLocalLeave = () => !this.currentCallToken && (!this.currentRoomToken || this.currentRoomToken === token)
	pendingLeave.promise = Promise.resolve().then(() => finishLeave(async () => {
		if (pendingRequests.length) {
			// Acknowledged POSTs finish on the server before DELETE. If the wait
			// expires, abort those transports and try one best-effort DELETE.
			await withCallRequestTimeout(Promise.allSettled(pendingRequests), K4_CALL_LEAVE_JOIN_WAIT_MS, (error) => {
				for (const { controller } of pendingJoins) {
					controller.abort(error)
				}
			}).catch(() => {})
		}
		if (!ownsLocalLeave() || (this.currentRoomToken && this.nextcloudSessionId !== pendingLeave.sessionId)) {
			throw new Error('Call leave no longer owns this session')
		}
		const controller = new AbortController()
		await withCallRequestTimeout(requestLeave({ signal: controller.signal }), K4_CALL_LEAVE_DELETE_TIMEOUT_MS, (error) => controller.abort(error))
	}, ownsLocalLeave))
	this.pendingCallLeaves.set(token, pendingLeave)
	if (ownsLocalLeave()) {
		this._trigger('beforeLeaveCall', [token, keepToken])
	}
	return pendingLeave.promise.finally(() => {
		if (this.pendingCallLeaves.get(token) === pendingLeave) {
			this.pendingCallLeaves.delete(token)
		}
	})
}

Signaling.Base.prototype._cancelPendingCallJoins = function(token, abortRequest = false) {
	const joins = []
	for (const pendingJoin of this.pendingCallJoins) {
		if (pendingJoin.token !== token) {
			continue
		}
		if (pendingJoin.request) {
			joins.push(pendingJoin)
		}
		if (pendingJoin.cancellation) {
			continue
		}
		pendingJoin.cancellation = new DOMException('Call join canceled', 'AbortError')
		if (abortRequest) {
			pendingJoin.controller.abort(pendingJoin.cancellation)
		}
	}
	return joins
}

Signaling.Base.prototype.leaveCallLocally = function(token) {
	this._cancelPendingCallJoins(token, true)
	this._trigger('beforeLeaveCall', [token, false])
	this._trigger('leaveCall', [token, false])
	if (token === this.currentCallToken) {
		this._resetCurrentCallParameters()
	}
}

// Connection to the internal signaling server provided by the app.
/**
 * @param {object} settings The signaling settings
 */
function Internal(settings) {
	Signaling.Base.prototype.constructor.apply(this, arguments)
	this.hideWarning = settings.hideWarning
	this.spreedArrayConnection = []

	this.pullMessageErrorToast = null
	this.pullMessagesFails = 0
	this.pullMessagesRequest = null

	this.isSendingMessages = false
	this.sendInterval = window.setInterval(function() {
		this.sendPendingMessages()
	}.bind(this), 500)

	this._joinCallAgainOnceDisconnected = false
	Signaling.Base.prototype._trigger.call(this, 'settingsUpdated', [settings])
}

Internal.prototype = new Signaling.Base()
Internal.prototype.constructor = Internal
Signaling.Internal = Internal

Signaling.Internal.prototype.disconnect = function() {
	this.spreedArrayConnection = []
	if (this.sendInterval) {
		window.clearInterval(this.sendInterval)
		this.sendInterval = null
	}
	Signaling.Base.prototype.disconnect.apply(this, arguments)
}

Signaling.Internal.prototype.on = function(ev/* , handler */) {
	Signaling.Base.prototype.on.apply(this, arguments)

	switch (ev) {
		case 'connect':
		// A connection is established if we can perform a request
		// through it.
			this._sendMessageWithCallback(ev)
			break
	}
}

Signaling.Internal.prototype.forceReconnect = function(newSession, flags) {
	if (newSession) {
		console.warn('Forced reconnects with a new session are not supported in the internal signaling; same session as before will be used')
	}

	if (flags !== undefined) {
		this.currentCallFlags = flags
	}

	// FIXME Naive reconnection routine; as the same session is kept peers
	// must be explicitly ended before the reconnection is forced.
	const token = this.currentCallToken
	this.leaveCall(token, true).then(() => {
		this._joinCallAgainOnceDisconnected = token === this.currentCallToken
	})
}

Signaling.Internal.prototype._sendMessageWithCallback = function(ev) {
	const message = [{
		ev,
	}]

	this._sendMessages(message)
		.then(function(result) {
			this._trigger(ev, [result.data.ocs.data])
		}.bind(this))
		.catch(function(err) {
			console.error(err)
			showError(t('spreed', 'Sending signaling message has failed'))
		})
}

Signaling.Internal.prototype._sendMessages = function(messages) {
	return axios.post(generateOcsUrl('apps/spreed/api/v3/signaling/{token}', { token: this.currentRoomToken }), {
		messages: JSON.stringify(messages),
	})
}

Signaling.Internal.prototype._joinRoomSuccess = function(token, sessionId) {
	this._joinCallAgainOnceDisconnected = false

	this.sessionId = sessionId
	this._trigger('sessionId', [this.sessionId])
	this._startPullingMessages()
	// Event needed to inform about chat relay support
	this._trigger('supportedFeatures', [])
}

Signaling.Internal.prototype._doLeaveRoom = function(token) {
	this._joinCallAgainOnceDisconnected = false
	this.pullMessagesRequest?.('canceled')
}

Signaling.Internal.prototype.sendCallMessage = function(data) {
	if (OC.debug) {
		console.debug('Sending', data)
	}

	if (data.type === 'answer') {
		console.debug('ANSWER', data)
	} else if (data.type === 'offer') {
		console.debug('OFFER', data)
	}
	this.spreedArrayConnection.push({
		ev: 'message',
		fn: JSON.stringify(data),
		sessionId: this.sessionId,
	})
}

/**
 * @private
 */
Signaling.Internal.prototype._startPullingMessages = function() {
	const token = this.currentRoomToken
	if (!token) {
		return
	}

	// Abort ongoing request
	if (this.pullMessagesRequest !== null) {
		this.pullMessagesRequest('canceled')
	}

	// Connect to the messages endpoint and pull for new messages
	const { request, cancel } = CancelableRequest(pullSignalingMessages)
	this.pullMessagesRequest = cancel
	request(token)
		.then(function(result) {
			this.pullMessagesFails = 0
			if (this.pullMessageErrorToast) {
				this.pullMessageErrorToast.hideToast()
				this.pullMessageErrorToast = null
			}

			result.data.ocs.data.forEach((message) => {
				let localParticipant

				if (OC.debug) {
					console.debug('Received', message)
				}

				this._trigger('onBeforeReceiveMessage', [message])
				switch (message.type) {
					case 'usersInRoom':
						k4log('sig.usersInRoom', { n: message.data.length, inCall: message.data.filter((p) => p.inCall).length })
						this._trigger('usersInRoom', [message.data])
						this._trigger('participantListChanged')

						localParticipant = message.data.find((participant) => participant.sessionId === this.sessionId)
						if (this._joinCallAgainOnceDisconnected && this.currentCallToken && localParticipant && !localParticipant.inCall) {
							this._joinCallAgainOnceDisconnected = false
							this._rejoinCall()
						}

						break
					case 'message':
						if (typeof (message.data) === 'string') {
							message.data = JSON.parse(message.data)
						}
						this._trigger('message', [message.data])
						break
					default:
						console.error('Unknown Signaling Message', message)
						break
				}
				this._trigger('onAfterReceiveMessage', [message])
			})
			this._startPullingMessages()
		}.bind(this))
		.catch(function(error) {
			if (token !== this.currentRoomToken) {
				// User navigated away in the meantime. Ignore
			} else if (isCancel(error) || error.code === 'ECONNABORTED') {
				console.debug('Pulling messages request was cancelled or aborted')
			} else if (error?.response?.status === 409) {
				// Participant joined a second time and this session was killed
				console.error('Session was killed but the conversation still exists')
				this._trigger('pullMessagesStoppedOnFail')

				EventBus.emit('duplicate-session-detected')
			} else if (error?.response?.status === 404 || error?.response?.status === 403) {
				// Conversation was deleted or the user was removed
				console.error('Conversation was not found anymore')
				EventBus.emit('deleted-session-detected')
			} else if (token) {
				if (this.pullMessagesFails === 1) {
					this.pullMessageErrorToast = showError(t('spreed', 'Lost connection to signaling server. Trying to reconnect.'), {
						timeout: TOAST_PERMANENT_TIMEOUT,
					})
				}
				if (this.pullMessagesFails === 30) {
					if (this.pullMessageErrorToast) {
						this.pullMessageErrorToast.hideToast()
					}

					// Giving up after 5 minutes
					this.pullMessageErrorToast = showError(t('spreed', 'Lost connection to signaling server.') + '\n' + messagePleaseTryToReload, {
						timeout: TOAST_PERMANENT_TIMEOUT,
					})
					return
				}

				this.pullMessagesFails++
				// Retry to pull messages after 10 seconds
				window.setTimeout(function() {
					this._startPullingMessages()
				}.bind(this), 10000)
			}
		}.bind(this))
}

/**
 * @private
 */
Signaling.Internal.prototype.sendPendingMessages = function() {
	if (!this.spreedArrayConnection.length || this.isSendingMessages) {
		return
	}

	const pendingMessagesLength = this.spreedArrayConnection.length
	this.isSendingMessages = true

	this._sendMessages(this.spreedArrayConnection).then(function(/* result */) {
		this.spreedArrayConnection.splice(0, pendingMessagesLength)
		this.isSendingMessages = false
	}.bind(this)).catch(function(/* xhr, textStatus, errorThrown */) {
		console.error('Sending pending signaling messages has failed.')
		this.isSendingMessages = false
	}.bind(this))
}

Signaling.Internal.prototype._joinCallSuccess = function(token) {
	if (this.hideWarning) {
		return
	}

	EventBus.emit('signaling-internal-show-warning', token)
}

// ket4tec (NAS_CLOUD#183): окно, пока сервер держит сессию для resume, и потолок задержки переподключения в нём
export const K4_RESUME_WINDOW_MS = 30000
export const K4_FAST_RECONNECT_MS = 2000
// после окна, пока мы в звонке, — не реже раза в 5 с (прогон 15.11: на 31-й с прыжок до 15,8 с, возврат через 17,5 с)
export const K4_CALL_RECONNECT_MS = 5000
// сокет не открылся за это время — попытка зависла (потерянный SYN ждёт ретрансмита ядра до 15 с), начать заново
export const K4_OPEN_TIMEOUT_MS = 4000
export const K4_RESUME_HELLO_TIMEOUT_MS = 4000

/**
 * ket4tec (NAS_CLOUD#183): потолок задержки переподключения сигнального сокета. Джиттер оставлен, чтобы при падении
 * сигнального сервера клиенты не приходили разом.
 *
 * @param {number} interval задержка по штатному backoff
 * @param {number} downFor сколько длится обрыв
 * @param {boolean} inCall мы в звонке
 * @param {number} [rnd] случайное 0..1
 * @return {number}
 */
export function k4ReconnectCap(interval, downFor, inCall, rnd = Math.random()) {
	if (downFor < K4_RESUME_WINDOW_MS) {
		return Math.min(interval, K4_FAST_RECONNECT_MS * (0.5 + 0.5 * rnd)) // 1–2 с: успеть resume
	}
	return inCall ? Math.min(interval, K4_CALL_RECONNECT_MS * (0.6 + 0.4 * rnd)) : interval // 3–5 с
}

/**
 * @param {object} settings The signaling settings
 * @param {string|string[]} urls The url of the signaling server
 */
function Standalone(settings, urls) {
	Signaling.Base.prototype.constructor.apply(this, arguments)
	if (typeof (urls) === 'string') {
		urls = [urls]
	}
	// We can connect to any of the servers.
	const idx = Math.floor(Math.random() * urls.length)
	// TODO(jojo): Try other server if connection fails.
	let url = urls[idx]
	// Make sure we are using websocket urls.
	if (url.startsWith('https://')) {
		url = 'wss://' + url.slice(8)
	} else if (url.startsWith('http://')) {
		url = 'ws://' + url.slice(7)
	}
	if (url.endsWith('/')) {
		url = url.slice(0, -1)
	}
	this.url = url + '/spreed'
	this.welcomeTimeoutMs = 3000
	this.initialReconnectIntervalMs = 1000
	this.maxReconnectIntervalMs = 16000
	this.reconnectIntervalMs = this.initialReconnectIntervalMs
	// ket4tec (NAS_CLOUD#183): сеть вернулась — переподключиться сразу, а не через накопленную задержку
	this._k4Online = () => this.k4Kick()
	window.addEventListener('online', this._k4Online)
	this.helloResponseErrorCount = 0
	this.ownSessionJoined = false
	this.joinedUsers = {}
	this.rooms = []
	this.connect()
	Signaling.Base.prototype._trigger.call(this, 'settingsUpdated', [settings])
}

Standalone.prototype = new Signaling.Base()
Standalone.prototype.constructor = Standalone
Signaling.Standalone = Standalone

Signaling.Standalone.prototype.reconnect = function() {
	if (this.reconnectTimer) {
		return
	}
	clearTimeout(this._k4ResumeHelloTimer)

	// Wiggle interval a little bit to prevent all clients from connecting
	// simultaneously in case the server connection is interrupted.
	let interval = this.reconnectIntervalMs - (this.reconnectIntervalMs / 2) + (this.reconnectIntervalMs * Math.random())
	// ket4tec (NAS_CLOUD#183): сервер держит сессию ~30 с после обрыва — всё это время стучимся часто, чтобы успеть resume.
	// ponytail: одинаковый потолок у всех клиентов; при массовом обрыве сервера они придут разом в первые 30 с
	this._k4DownAt ??= Date.now()
	interval = k4ReconnectCap(interval, Date.now() - this._k4DownAt, !!this.currentCallToken)
	console.info('Reconnect in', interval)
	k4log('sig.reconnect', { in: Math.round(interval) })
	calllog('signaling', { st: 'reconnect', ms: Math.round(interval) })
	if (!k4net.sigDown) {
		this._k4LostSession = this.sessionId
	}
	k4net.downAt ??= Date.now()
	k4net.sigDown = true
	this.reconnectTimer = window.setTimeout(function() {
		this.reconnectTimer = null
		this.connect()
	}.bind(this), interval)
	this.reconnectIntervalMs = this.reconnectIntervalMs * 2
	if (this.reconnectIntervalMs > this.maxReconnectIntervalMs) {
		this.reconnectIntervalMs = this.maxReconnectIntervalMs
	}
	if (this.socket) {
		this.socket.close()
		this.socket = null
	}
}

Signaling.Standalone.prototype._k4ControlOnly = function() {
	return !!this.currentCallToken && !!k4net.downAt && Date.now() - k4net.downAt < 15000
		&& navigator.onLine !== false && mediaFlow(k4stats.peers) === 'flowing'
}

Signaling.Standalone.prototype._k4WarnWhenNeeded = function(kind) {
	clearTimeout(this._k4WarningTimer)
	const check = () => {
		if (!k4net.sigDown) {
			return
		}
		if (this._k4ControlOnly()) {
			this._k4WarningTimer = setTimeout(check, 1000)
			return
		}
		if (kind === 'error' && this.signalingConnectionError === null) {
			this.signalingConnectionError = showError(t('spreed', 'Failed to connect. Retrying …'), { timeout: TOAST_PERMANENT_TIMEOUT })
		} else if (kind === 'warning' && this.signalingConnectionWarning === null) {
			this.signalingConnectionWarning = showWarning(t('spreed', 'Connecting is taking longer than expected …'), { timeout: TOAST_PERMANENT_TIMEOUT })
		}
	}
	check()
}

Signaling.Standalone.prototype.connect = function() {
	if (this.signalingConnectionError === null
		&& this.signalingConnectionWarning === null) {
		this.signalingConnectionTimeout = setTimeout(() => {
			if (k4net.sigDown) {
				Signaling.Standalone.prototype._k4WarnWhenNeeded.call(this, 'warning')
			} else {
				this.signalingConnectionWarning = showWarning(t('spreed', 'Connecting is taking longer than expected …'), { timeout: TOAST_PERMANENT_TIMEOUT })
			}
		}, 2000)
	}

	if (this._pendingUpdateSettingsPromise) {
		console.info('Deferring establishing signaling connection until signaling settings are updated')

		this._pendingUpdateSettingsPromise.then(() => {
			// "reconnect()" is called instead of "connect()", even if that
			// slightly delays the connection, as "reconnect()" prevents
			// duplicated connection requests.
			this.reconnect()
		})

		return
	}

	console.debug('Connecting to ' + this.url + ' for ' + this.settings.token)
	this.callbacks = {}
	this.id = 1
	this.pendingMessages = []
	this.connected = false
	this._forceReconnect = false
	this._isRejoiningConversationWithNewSession = false
	this.socket = new WebSocket(this.url)
	window.signalingSocket = this.socket
	// ket4tec (NAS_CLOUD#183, прогон 15.11): попытка на 9,0 с повисла в CONNECTING до 24,3 с — у сокета нет своего таймаута
	const sock = this.socket
	this._k4LastSendAt = Date.now()
	this._k4SocketAt = Date.now()
	this._k4LastReceiveAt = null
	clearTimeout(this._k4KeepaliveTimer)
	if (this.currentCallToken) {
		Signaling.Standalone.prototype._k4ScheduleKeepalive.call(this, sock)
	}
	clearTimeout(this._k4OpenTimer)
	this._k4OpenTimer = setTimeout(() => {
		if (this.socket !== sock || sock.readyState !== 0) { // 0 = CONNECTING
			return
		}
		console.info('Signaling socket did not open in', K4_OPEN_TIMEOUT_MS, 'ms, retrying')
		k4log('sig.open_timeout')
		sock.onopen = sock.onclose = sock.onerror = sock.onmessage = null
		try {
			sock.close()
		} catch (e) {
			// ignore
		}
		this.socket = null
		this.reconnect()
	}, K4_OPEN_TIMEOUT_MS)
	this.socket.onopen = function(event) {
		if (this.socket !== sock) {
			return
		}
		console.debug('Connected', event)
		k4log('sig.open')
		calllog('signaling', { st: 'open' })
		if (this.signalingConnectionTimeout !== null) {
			clearTimeout(this.signalingConnectionTimeout)
			this.signalingConnectionTimeout = null
		}
		if (this.signalingConnectionWarning !== null) {
			this.signalingConnectionWarning.hideToast()
			this.signalingConnectionWarning = null
		}
		this.reconnectIntervalMs = this.initialReconnectIntervalMs
		this._k4DownAt = null // ket4tec (NAS_CLOUD#183)
		if (this.settings.helloAuthParams['2.0']) {
			this.waitForWelcomeTimeout = setTimeout(this.welcomeTimeout.bind(this), this.welcomeTimeoutMs)
		} else {
			this.sendHello()
		}
	}.bind(this)
	this.socket.onerror = function(event) {
		if (this.socket !== sock) {
			return
		}
		console.error('Error', event)
		k4log('sig.error')
		calllog('signaling', { st: 'error', age: Date.now() - this._k4SocketAt, sent: Date.now() - this._k4LastSendAt, recv: this._k4LastReceiveAt ? Date.now() - this._k4LastReceiveAt : -1, hidden: document.hidden ? 1 : 0 })
		if (this.signalingConnectionTimeout !== null) {
			clearTimeout(this.signalingConnectionTimeout)
			this.signalingConnectionTimeout = null
		}
		if (this.signalingConnectionWarning !== null) {
			this.signalingConnectionWarning.hideToast()
			this.signalingConnectionWarning = null
		}
		this.reconnect()
		Signaling.Standalone.prototype._k4WarnWhenNeeded.call(this, 'error')
	}.bind(this)
	this.socket.onclose = function(event) {
		if (this.socket !== sock) {
			return
		}
		console.debug('Close', event)
		k4log('sig.close', { code: event.code, reason: String(event.reason || '').slice(0, 60) })
		calllog('signaling', { st: 'close', code: event.code, age: Date.now() - this._k4SocketAt, sent: Date.now() - this._k4LastSendAt, recv: this._k4LastReceiveAt ? Date.now() - this._k4LastReceiveAt : -1, hidden: document.hidden ? 1 : 0 })
		if (this.signalingConnectionTimeout !== null) {
			clearTimeout(this.signalingConnectionTimeout)
			this.signalingConnectionTimeout = null
		}
		if (this.signalingConnectionWarning !== null) {
			this.signalingConnectionWarning.hideToast()
			this.signalingConnectionWarning = null
		}
		if (event.code === 1001 && this.signalingConnectionError !== null) {
			this.signalingConnectionError.hideToast()
			this.signalingConnectionError = null
		}
		if (this.socket && event.code !== 1001) {
			console.debug('Reconnecting socket as the connection was closed unexpected')
			this.reconnect()
		}
	}.bind(this)
	this.socket.onmessage = function(event) {
		if (this.socket !== sock) {
			return
		}
		this._k4LastReceiveAt = Date.now()
		let data = event.data
		if (typeof (data) === 'string') {
			data = JSON.parse(data)
		}
		if (OC.debug) {
			console.debug('Received', data)
		}
		const id = data.id
		if (id && Object.hasOwn(this.callbacks, id)) {
			const cb = this.callbacks[id]
			delete this.callbacks[id]
			cb(data)
		}
		this._trigger('onBeforeReceiveMessage', [data])
		const message = {}
		switch (data.type) {
			case 'welcome':
				k4log('sig.welcome')
				this.welcomeReceived(data)
				break
			case 'hello':
				if (!id) {
				// Only process if not received as result of our "hello".
					k4log('sig.hello')
					this.helloResponseReceived(data)
				}
				break
			case 'room':
				if (this.currentRoomToken && data.room.roomid !== this.currentRoomToken) {
					this._trigger('roomChanged', [this.currentRoomToken, data.room.roomid])
					this.joinedUsers = {}
					this.currentRoomToken = null
					this.nextcloudSessionId = null
				} else {
				// TODO(fancycode): Only fetch properties of room that was modified.
					EventBus.emit('should-refresh-conversations')
				}
				break
			case 'event':
				this.processEvent(data)
				break
			case 'message':
				// ket4tec (NAS_CLOUD#154): «control» (forceMute/askUnmute) доверяем только серверному каналу 'control' (его пускает лишь модератор);
				// обычное сообщение с type 'control' может прислать кто угодно, в том числе гость
				if (data.message.data?.type === 'control') {
					break
				}
				data.message.data.from = data.message.sender.sessionid
				this._trigger('message', [data.message.data])
				break
			case 'control':
				message.type = 'control'
				message.payload = data.control.data
				message.from = data.control.sender.sessionid
				this._trigger('message', [message])
				break
			case 'dialout':
				this.processDialOutEvent(data)
				break
			case 'transient':
				this.processTransientEvent(data)
				break
			case 'error':
				switch (data.error.code) {
					case 'processing_failed':
						console.error('An error occurred processing the signaling message, please ask your server administrator to check the log file')
						break
					case 'token_expired':
						this.processErrorTokenExpired()
						break
					case 'no_such_room':
						console.error('An error occurred getting the room for user')
						break
					default:
						console.error('Ignore unknown error: %s', JSON.stringify(data.error))
						this._trigger('error', [data.error])
						break
				}
				break
			default:
				if (!id) {
					console.error('Ignore unknown event', data)
				}
				break
		}
		this._trigger('onAfterReceiveMessage', [data])
	}.bind(this)
}

Signaling.Standalone.prototype.welcomeReceived = function(data) {
	console.debug('Welcome received', data)
	if (this.waitForWelcomeTimeout !== null) {
		clearTimeout(this.waitForWelcomeTimeout)
		this.waitForWelcomeTimeout = null
	}

	this.features = {}
	let i
	if (data.welcome && data.welcome.features) {
		const features = data.welcome.features
		for (i = 0; i < features.length; i++) {
			this.features[features[i]] = true
		}
	}

	this.sendHello()
}

Signaling.Standalone.prototype.welcomeTimeout = function() {
	console.warn('No welcome received, assuming old-style signaling server')
	this.sendHello()
}

Signaling.Standalone.prototype.sendBye = function() {
	if (this.connected) {
		this.doSend({
			type: 'bye',
			bye: {},
		})
	}
	this.resumeId = null
	this.signalingRoomJoined = null
}

Signaling.Standalone.prototype.disconnect = function() {
	clearTimeout(this._k4KeepaliveTimer)
	clearTimeout(this._k4WarningTimer)
	clearTimeout(this._k4ResumeHelloTimer)
	window.removeEventListener('online', this._k4Online) // ket4tec (NAS_CLOUD#183)
	this.sendBye()
	if (this.socket) {
		this.socket.close()
		this.socket = null
	}
	Signaling.Base.prototype.disconnect.apply(this, arguments)
}

/**
 * ket4tec (NAS_CLOUD#183): смена сети — пересоздать сокет и возобновить ту же сессию (hello с resumeid), без нового входа.
 * После смены адреса старый сокет часто «висит» (TCP молча мёртв) и не закрывается сам ещё десятки секунд, поэтому
 * открытый сокет закрываем принудительно. Сигнальный сервер держит сессию ~30 с после обрыва: остальные никакого
 * выхода не видят. cb вызывается после ответа hello, только если сессия та же (новая — штатный путь входа сам всё сделает).
 *
 * @param {Function} cb что сделать после возобновления (перезапуск ICE)
 */
Signaling.Standalone.prototype.k4Resume = function(cb) {
	const sid = this.sessionId
	if (this._k4ResumeCb) {
		this.off('connect', this._k4ResumeCb)
	}
	this._k4ResumeCb = () => {
		this.off('connect', this._k4ResumeCb)
		this._k4ResumeCb = null
		if (this.sessionId === sid) {
			cb()
		}
	}
	this.on('connect', this._k4ResumeCb)
	if (this.reconnectTimer) {
		this.k4Kick() // переподключение ждёт задержку — стучимся сразу
		return
	}
	if (!this.connected || !this.socket) {
		return // соединение уже открывается: ждём его hello
	}
	const old = this.socket
	old.onopen = old.onclose = old.onerror = old.onmessage = null // поздний onclose старого сокета не должен рвать новый
	try {
		old.close()
	} catch (e) {
		// ignore
	}
	this.socket = null
	if (!k4net.sigDown) {
		this._k4LostSession = this.sessionId
	}
	k4net.downAt ??= Date.now()
	k4net.sigDown = true
	this.connect()
}

/**
 * ket4tec (NAS_CLOUD#183): сбросить накопленную задержку переподключения и, если сокет ждёт её, подключиться сейчас.
 */
Signaling.Standalone.prototype.k4Kick = function() {
	this.reconnectIntervalMs = this.initialReconnectIntervalMs
	if (this.reconnectTimer) {
		clearTimeout(this.reconnectTimer)
		this.reconnectTimer = null
		this.connect()
	}
}

Signaling.Standalone.prototype.forceReconnect = function(newSession, flags) {
	if (flags !== undefined) {
		this.currentCallFlags = flags
	}

	if (!this.connected) {
		if (!newSession) {
			// Not connected, will do reconnect anyway.
			return
		}

		this._forceReconnect = true
		this.resumeId = null
		this.signalingRoomJoined = null
		return
	}

	this._forceReconnect = false
	if (newSession) {
		const token = this.currentRoomToken
		const previousSessionId = this.nextcloudSessionId
		if (this.currentCallToken) {
			// Mark this session as "no longer in the call".
			this.leaveCall(this.currentCallToken, true)
		}

		this._isRejoiningConversationWithNewSession = true

		rejoinConversation(token)
			.then((response) => {
				if (this.currentRoomToken !== token || this.nextcloudSessionId !== previousSessionId) {
					return
				}
				// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
				store.commit('setInCall', {
					token: this.currentRoomToken,
					sessionId: this.nextcloudSessionId,
					flags: PARTICIPANT.CALL_FLAG.DISCONNECTED,
				})

				this._setRoomSession(token, response.data.ocs.data.sessionId, previousSessionId)
				calllogSession(this.currentRoomToken, this.nextcloudSessionId) // ket4tec: журнал получает новую сессию, иначе 403

				// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
				actorStore.setCurrentParticipant(response.data.ocs.data)
				// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
				store.commit('setInCall', {
					token: this.currentRoomToken,
					sessionId: this.nextcloudSessionId,
					flags: this.currentCallFlags || PARTICIPANT.CALL_FLAG.DISCONNECTED,
				})

				this.sendBye()
				if (this.socket) {
					// Trigger reconnect.
					this.socket.close()
				}
			})
	} else if (this.socket) {
		// Trigger reconnect.
		this.socket.close()
	}
}

Signaling.Standalone.prototype.sendCallMessage = function(data) {
	if (data.type === 'control') {
		this.doSend({
			type: 'control',
			control: {
				recipient: {
					type: 'session',
					sessionid: data.to,
				},
				data: data.payload,
			},
		})

		return
	}

	this.doSend({
		type: 'message',
		message: {
			recipient: {
				type: 'session',
				sessionid: data.to,
			},
			data,
		},
	})
}

Signaling.Standalone.prototype.sendRoomMessage = function(data) {
	if (!this.currentCallToken) {
		console.warn('Not in a room, not sending room message', data)
		return
	}

	this.doSend({
		type: 'message',
		message: {
			recipient: {
				type: 'room',
			},
			data,
		},
	})
}

// Keep the authenticated control socket active during a call. This is not a
// liveness probe: a successful send does not prove that media or signaling works.
Signaling.Standalone.prototype._k4ScheduleKeepalive = function(sock) {
	this._k4KeepaliveTimer = setTimeout(() => {
		if (this.socket !== sock || !this.currentCallToken) {
			return
		}
		if (sock.readyState === WebSocket.OPEN && this.connected && this.sessionId && this.currentCallToken
			&& Date.now() - this._k4LastSendAt >= 15000) {
			try {
				sock.send(JSON.stringify({ type: 'message', message: { recipient: { type: 'session', sessionid: this.sessionId }, data: { type: 'k4Keepalive' } } }))
				this._k4LastSendAt = Date.now()
			} catch (error) {
				// The normal socket error/close path owns reconnection.
			}
		}
		Signaling.Standalone.prototype._k4ScheduleKeepalive.call(this, sock)
	}, 3000)
}

Signaling.Standalone.prototype.doSend = function(msg, callback) {
	if ((!this.connected && msg.type !== 'hello') || this.socket === null) {
		// Defer sending any messages until the hello response has been
		// received and when the socket is open
		this.pendingMessages.push([msg, callback])
		return
	}

	if (callback) {
		const id = this.id++
		this.callbacks[id] = callback
		msg.id = '' + id
	}
	if (OC.debug) {
		console.debug('Sending', msg)
	}
	this.socket.send(JSON.stringify(msg))
	this._k4LastSendAt = Date.now()
}

Signaling.Standalone.prototype._getBackendUrl = function(baseURL = undefined) {
	return generateOcsUrl('apps/spreed/api/v3/signaling/backend', {}, { baseURL })
}

Signaling.Standalone.prototype.sendHello = async function() {
	if (this.resumeId) {
		console.debug('Trying to resume session', this.sessionId)
		const msg = {
			type: 'hello',
			hello: {
				version: '1.0',
				resumeid: this.resumeId,
			},
		}
		// The socket may open while the signaling server still cannot answer hello.
		// Keep the resume ID and retry the same session if the response stalls.
		const socket = this.socket
		clearTimeout(this._k4ResumeHelloTimer)
		this._k4ResumeHelloTimer = setTimeout(() => {
			if (!socket || this.socket !== socket || this.connected) {
				return
			}
			k4log('sig.resume_hello_timeout')
			socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null
			this.reconnect()
		}, K4_RESUME_HELLO_TIMEOUT_MS)
		this.doSend(msg, this.helloResponseReceived.bind(this))
		return
	}

	// Already reconnected with a new session.
	this._forceReconnect = false
	const url = this._getBackendUrl()
	let helloVersion
	if (this.hasFeature('hello-v2') && this.settings.helloAuthParams['2.0']) {
		helloVersion = '2.0'
	} else {
		helloVersion = '1.0'
	}
	const features = ['chat-relay']

	try {
		if (Encryption.isEnabled()) {
			const isSupported = await Encryption.isSupported()
			if (isSupported) {
				features.push('encryption')
			}
		}
	} catch (error) {
		// Ignore any errors.
	}

	const msg = {
		type: 'hello',
		hello: {
			version: helloVersion,
			auth: {
				url,
				params: this.settings.helloAuthParams[helloVersion],
			},
		},
	}
	if (features.length > 0) {
		msg.hello.features = features
	}
	if (this.settings.helloAuthParams.internal) {
		msg.hello.auth.type = 'internal'
		msg.hello.auth.params = this.settings.helloAuthParams.internal
	}
	this.doSend(msg, this.helloResponseReceived.bind(this))
}

Signaling.Standalone.prototype.helloResponseReceived = function(data) {
	clearTimeout(this._k4ResumeHelloTimer)
	console.debug('Hello response received', data)
	if (data.type !== 'hello') {
		if (this.resumeId) {
			// Resuming the session failed, reconnect as new session.
			this.resumeId = ''
			this.sendHello()
			return
		}

		this.helloResponseErrorCount++

		if (this.signalingConnectionError === null && this.helloResponseErrorCount < 5) {
			this.signalingConnectionError = showError(t('spreed', 'Failed to connect. Retrying …'), {
				timeout: TOAST_PERMANENT_TIMEOUT,
			})
		} else if (this.helloResponseErrorCount === 5) {
			// Switch to a different message as several errors in a row in hello
			// responses indicate that the signaling server might be unable to
			// connect to Nextcloud.
			if (this.signalingConnectionError) {
				this.signalingConnectionError.hideToast()
			}
			this.signalingConnectionError = showError(t('spreed', 'Failed to connect. The signaling server may be set up incorrectly'), {
				timeout: TOAST_PERMANENT_TIMEOUT,
			})
		}

		// TODO(fancycode): How should this be handled better?
		const url = this._getBackendUrl()
		console.error('Could not connect to server using backend url %s %o', url, data)
		this.reconnect()
		return
	}

	clearTimeout(this._k4WarningTimer)
	if (k4net.downAt) {
		calllog('control_recover', { ms: Date.now() - k4net.downAt, same: this._k4LostSession && this._k4LostSession === data.hello.sessionid ? 1 : 0, media: mediaFlow(k4stats.peers), hidden: document.hidden ? 1 : 0 })
	}
	k4net.sigDown = false
	k4net.downAt = null
	this.helloResponseErrorCount = 0

	if (this.signalingConnectionError !== null) {
		this.signalingConnectionError.hideToast()
		this.signalingConnectionError = null
	}

	const resumedSession = !!this.resumeId
	this.connected = true
	if (this._forceReconnect && resumedSession) {
		console.info('Perform pending forced reconnect')
		this.forceReconnect(true)
		return
	}
	this.sessionId = data.hello.sessionid
	this._trigger('sessionId', [this.sessionId])
	this.resumeId = data.hello.resumeid
	this.features = {}
	let i
	if (data.hello.server && data.hello.server.features) {
		const features = data.hello.server.features
		for (i = 0; i < features.length; i++) {
			this.features[features[i]] = true
		}
	}

	if (!this.settings.helloAuthParams.internal
		&& ((!this.hasFeature('audio-video-permissions') && hasTalkFeature('local', 'conversation-permissions')) // Talk v13
			|| !this.hasFeature('incall-all') // Talk v15
			|| (!this.hasFeature('switchto') && hasTalkFeature('local', 'breakout-rooms-v1')) // Talk v16
			|| (!this.hasFeature('federation') && hasTalkFeature('local', 'federation-v2')) // Talk v20
		)) {
		if (getCurrentUser()?.isAdmin) {
			showError(
				t('spreed', 'High-performance backend needs to be updated.'),
				{
					timeout: TOAST_PERMANENT_TIMEOUT,
				},
			)
		} else {
			showError(
				t('spreed', 'The server is misconfigured. Please contact your administration.'),
				{
					timeout: TOAST_PERMANENT_TIMEOUT,
				},
			)
		}

		console.error('The configured signaling server needs to be updated to be compatible with this version of Talk. Please contact your administration.')
	}

	const messages = this.pendingMessages
	this.pendingMessages = []
	for (i = 0; i < messages.length; i++) {
		const msg = messages[i][0]
		const callback = messages[i][1]
		this.doSend(msg, callback)
	}

	this._trigger('connect')
	if (!resumedSession && this.currentRoomToken && (this.nextcloudSessionId || this.settings.helloAuthParams.internal)) {
		this.joinRoom(this.currentRoomToken, this.nextcloudSessionId)
	}
}

Signaling.Standalone.prototype.joinRoom = function(token, sessionId, rejoinFromSessionId) {
	if (rejoinFromSessionId && (this.currentRoomToken !== token || this.nextcloudSessionId !== rejoinFromSessionId)) {
		return Promise.resolve(false)
	}
	this.ownSessionJoined = false

	if (!this.sessionId) {
		if (this._pendingJoinRoomPromise && this._pendingJoinRoomPromise.token === token) {
			this._setRoomSession(token, sessionId, rejoinFromSessionId)
			return this._pendingJoinRoomPromise
		}

		if (this._pendingJoinRoomPromise) {
			this._pendingJoinRoomPromise.reject()
		}

		let pendingJoinRoomPromiseResolve
		let pendingJoinRoomPromiseReject
		this._pendingJoinRoomPromise = new Promise((resolve, reject) => {
			// The Promise executor is run even before the Promise constructor
			// has finished, so "this._pendingJoinRoomPromise" is not available
			// yet.
			pendingJoinRoomPromiseResolve = resolve
			pendingJoinRoomPromiseReject = reject
		})
		this._pendingJoinRoomPromise.resolve = pendingJoinRoomPromiseResolve
		this._pendingJoinRoomPromise.reject = pendingJoinRoomPromiseReject
		this._pendingJoinRoomPromise.token = token

		// If we would join without a connection to the signaling server here,
		// the room would be re-joined again in the "helloResponseReceived"
		// callback, leading to two entries for anonymous participants.
		console.info('Not connected to signaling server yet, defer joining room', token)
		this._setRoomSession(token, sessionId, rejoinFromSessionId)
		return this._pendingJoinRoomPromise
	}

	if (this._pendingJoinRoomPromise && this._pendingJoinRoomPromise.token !== token) {
		this._pendingJoinRoomPromise.reject()
		delete this._pendingJoinRoomPromise
	}

	if (!this._pendingJoinRoomPromise) {
		return Signaling.Base.prototype.joinRoom.apply(this, arguments)
	}

	const pendingJoinRoomPromise = this._pendingJoinRoomPromise
	delete this._pendingJoinRoomPromise

	Signaling.Base.prototype.joinRoom.apply(this, arguments)
		.then(() => { pendingJoinRoomPromise.resolve() })
		.catch((reason) => { pendingJoinRoomPromise.reject(reason) })

	return pendingJoinRoomPromise
}

Signaling.Standalone.prototype._joinRoomSuccess = function(token, nextcloudSessionId) {
	if (!this.sessionId) {
		console.error('No hello response received yet, not joining room', token)
		return
	}

	console.debug('Join room', token)
	const message = {
		type: 'room',
		room: {
			roomid: token,
			// Pass the Nextcloud session id to the signaling server. The
			// session id will be passed through to Nextcloud to check if
			// the (Nextcloud) user is allowed to join the room.
			sessionid: nextcloudSessionId,
		},
	}

	if (this.settings.federation?.server) {
		message.room.federation = {
			signaling: this.settings.federation.server,
			url: this._getBackendUrl(this.settings.federation.nextcloudServer),
			roomid: this.settings.federation.roomId,
			token: this.settings.federation.helloAuthParams.token,
		}
	}

	this.doSend(message, function(data) {
		this.joinResponseReceived(data, token)
	}.bind(this))
}

Signaling.Standalone.prototype.joinCall = function(token, flags, silent, recordingConsent, silentFor) {
	if (this.signalingRoomJoined !== token) {
		console.debug('Not joined room yet, not joining call', token)

		if (this.pendingJoinCall && this.pendingJoinCall.token === token) {
			return this.pendingJoinCall.promise
		} else if (this.pendingJoinCall && this.pendingJoinCall.token !== token) {
			this.pendingJoinCall.reject(new Error('Pending join call canceled for ' + this.pendingJoinCall.token))
		}

		const promise = new Promise((resolve, reject) => {
			this.pendingJoinCall = {
				token,
				flags,
				silent,
				recordingConsent,
				silentFor,
				resolve,
				reject,
			}
		})

		this.pendingJoinCall.promise = promise

		return this.pendingJoinCall.promise
	}

	// When using an internal client no request is done and joining the call
	// just succeeds (the incall flags were already set when the room was
	// joined).
	if (this.settings.helloAuthParams.internal) {
		return new Promise((resolve, reject) => {
			this._trigger('beforeJoinCall', [token])

			this.currentCallToken = token
			if (this.socket) {
				clearTimeout(this._k4KeepaliveTimer)
				this._k4ScheduleKeepalive(this.socket)
			}
			this.currentCallFlags = flags
			this.currentCallSilent = silent
			this.currentCallRecordingConsent = recordingConsent
			this.currentCallSilentFor = silentFor
			this._trigger('joinCall', [token, flags])

			resolve()
		})
	}

	return Signaling.Base.prototype.joinCall.apply(this, arguments)
}

Signaling.Standalone.prototype._cancelPendingCallJoins = function(token, abortRequest) {
	if (this.pendingJoinCall?.token === token) {
		this.pendingJoinCall.reject(new DOMException('Call join canceled', 'AbortError'))
		this.pendingJoinCall = null
	}
	return Signaling.Base.prototype._cancelPendingCallJoins.call(this, token, abortRequest)
}

Signaling.Standalone.prototype.joinResponseReceived = function(data, token) {
	console.debug('Joined', data, token)

	if (data.type === 'error' && data.error.code === 'no_such_room') {
		this.processErrorNoSuchRoom()
		return
	}

	this._rejoinRoomAfterInvalidSession = null
	this.signalingRoomJoined = token
	if (this.pendingJoinCall && token === this.pendingJoinCall.token) {
		const pendingJoinCallResolve = this.pendingJoinCall.resolve
		const pendingJoinCallReject = this.pendingJoinCall.reject

		const { flags, silent, recordingConsent, silentFor } = this.pendingJoinCall
		this.joinCall(token, flags, silent, recordingConsent, silentFor)
			.then(() => {
				pendingJoinCallResolve()
			}).catch((error) => {
				pendingJoinCallReject(error)
			})

		this.pendingJoinCall = null
	}
	if (this.roomCollection) {
		// The list of rooms is not fetched from the server. Update ping
		// of joined room so it gets sorted to the top.
		this.roomCollection.forEach(function(room) {
			if (room.get('token') === token) {
				room.set('lastPing', convertToUnix(Date.now()))
			}
		})
		this.roomCollection.sort()
	}

	this._trigger('supportedFeatures', Object.keys(this.features))
}

Signaling.Standalone.prototype._doLeaveRoom = function(token) {
	console.debug('Leave room', token)
	this.doSend({
		type: 'room',
		room: {
			roomid: '',
		},
	}, function(data) {
		console.debug('Left', data)
		this.signalingRoomJoined = null
		// Any users we previously had in the room also "left" for us.
		const leftUsers = Object.keys(this.joinedUsers)
		if (leftUsers.length) {
			this._trigger('usersLeft', [leftUsers])
		}
		this.joinedUsers = {}
	}.bind(this))
}

Signaling.Standalone.prototype.processEvent = function(data) {
	switch (data.event.target) {
		case 'room':
			this.processRoomEvent(data)
			break
		case 'roomlist':
			this.processRoomListEvent(data)
			break
		case 'participants':
			this.processRoomParticipantsEvent(data)
			break
		default:
			console.error('Unsupported event target', data)
			break
	}
}

Signaling.Standalone.prototype.processDialOutEvent = function(data) {
	if (data.dialout.callid) {
		// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
		store.dispatch('processDialOutAnswer', { callid: data.dialout.callid })
	} else if (data.dialout.error) {
		console.debug(data.dialout.error)
	}
}

Signaling.Standalone.prototype.processTransientEvent = function(data) {
	switch (data.transient.type) {
		case 'set':
			if (data.transient.key.startsWith('callstatus_')) {
				// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
				store.dispatch('processTransientCallStatus', { value: data.transient.value })
			}
			break
		case 'remove':
		// ignore event
			break
		case 'initial':
			if (data.transient.data) {
				// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
				store.dispatch('addPhonesStates', { phoneStates: data.transient.data })
			}
			break
		default:
			console.error('Unsupported event type', data)
			break
	}
}

Signaling.Standalone.prototype.processRoomEvent = function(data) {
	let i
	let joinedUsers = []
	let leftSessionIds = []
	switch (data.event.type) {
		case 'join':
			joinedUsers = data.event.join || []
			if (joinedUsers.length) {
				console.debug('Users joined', joinedUsers)

				let userListIsDirty = false
				for (i = 0; i < joinedUsers.length; i++) {
					this.joinedUsers[joinedUsers[i].sessionid] = joinedUsers[i]

					if (this.settings.userId && joinedUsers[i].userid === this.settings.userId) {
						if (joinedUsers[i].sessionid === this.sessionId) {
						// We are ignoring joins before we found our own message,
						// as otherwise you get the warning for your own old session immediately
							this.ownSessionJoined = true
						}
					} else {
						userListIsDirty = true
					}
				}
				this._trigger('usersJoined', [joinedUsers])
				if (userListIsDirty) {
					this._trigger('participantListChanged')
				}
			}
			break
		case 'leave':
			leftSessionIds = data.event.leave || []
			if (leftSessionIds.length) {
				console.debug('Users left', leftSessionIds)
				for (i = 0; i < leftSessionIds.length; i++) {
					delete this.joinedUsers[leftSessionIds[i]]
				}
				this._trigger('usersLeft', [leftSessionIds])
				this._trigger('participantListChanged')
			}
			break
		case 'switchto':
			EventBus.emit('switch-to-conversation', {
				token: data.event.switchto.roomid,
			})
			break
		case 'message':
			this.processRoomMessageEvent(data.event.message.roomid, data.event.message.data)
			break
		default:
			console.error('Unknown room event', data)
			break
	}
}

Signaling.Standalone.prototype.processRoomMessageEvent = function(token, data) {
	switch (data.type) {
		case 'chat':
			if ('comment' in data.chat) {
				const { lastCommonRead: lastCommonReadMessage, ...comment } = data.chat.comment
				EventBus.emit('signaling-message-received', { token, message: { ...comment, token }, lastCommonReadMessage })
			} else {
				// TOREMOVE after HPB next release
				EventBus.emit('should-refresh-chat-messages')
			}
			break
		case 'recording':
			EventBus.emit('signaling-recording-status-changed', [token, data.recording.status])
			break
		default:
			console.error('Unknown room message event', data)
	}
}

Signaling.Standalone.prototype.processRoomListEvent = function(data) {
	switch (data.event.type) {
		case 'delete':
			console.debug('Room list event', data)
			EventBus.emit('should-refresh-conversations', { all: true })
			break
		case 'update':
			if (data.event.update.properties['participant-list']) {
				console.debug('Room list event for participant list', data)
				if (data.event.update.roomid === this.currentRoomToken) {
					this._trigger('participantListUpdated')
					this._trigger('participantListChanged')
				} else {
				// Participant list in another room changed, we don't really care
				}
				break
			} else {
			// Some keys do not exactly match those in the room data, so they
			// are normalized before emitting the event.
				const properties = data.event.update.properties
				const normalizedProperties = {}

				Object.keys(properties).forEach((key) => {
					if (key === 'active-since') {
						return
					}

					let normalizedKey = key
					if (key === 'lobby-state') {
						normalizedKey = 'lobbyState'
					} else if (key === 'lobby-timer') {
						normalizedKey = 'lobbyTimer'
					} else if (key === 'read-only') {
						normalizedKey = 'readOnly'
					} else if (key === 'sip-enabled') {
						normalizedKey = 'sipEnabled'
					}

					normalizedProperties[normalizedKey] = properties[key]
				})

				EventBus.emit('should-refresh-conversations', {
					token: data.event.update.roomid,
					properties: normalizedProperties,
				})
				break
			}
		case 'disinvite':
			if (data.event?.disinvite?.roomid === this.currentRoomToken) {
				if (this._isRejoiningConversationWithNewSession) {
					console.debug('Rejoining conversation with new session, "disinvite" message ignored')
					return
				}
				console.error('User or session was removed from the conversation, redirecting')
				EventBus.emit('deleted-session-detected')
				break
			}

			EventBus.emit('should-refresh-conversations', { all: true })
			break
		default:
			console.debug('Room list event', data)
			EventBus.emit('should-refresh-conversations')
			break
	}
}

Signaling.Standalone.prototype.processRoomParticipantsEvent = function(data) {
	switch (data.event.type) {
		case 'update':
			if (data.event.update.all) {
			// With `"all": true`
				if (data.event.update.incall === 0) {
					this._trigger('allUsersChangedInCallToDisconnected', [data.event.update.roomid || this.currentRoomToken])
				} else {
					console.error('Unknown room participant event', data)
				}
			} else {
				console.debug('Users changed', data.event.update.users || [])
				k4log('sig.usersChanged', { n: (data.event.update.users || []).length, inCall: (data.event.update.users || []).filter((p) => p.inCall).length })
				// With updated user list
				this._trigger('usersChanged', [data.event.update.users || []])
			}
			this._trigger('participantListChanged')
			break
		case 'flags':
			this._trigger('participantFlagsChanged', [data.event.flags || []])
			break
		default:
			console.error('Unknown room participant event', data)
			break
	}
}

Signaling.Standalone.prototype.processErrorNoSuchRoom = function() {
	// 'no_such_room' is a generic rejection of a room join:
	// - the room might be gone;
	// - the user might no longer be a participant (banned/removed);
	// - the client was offline and then WS reconnects to the room with a stale PHP session id).
	//
	// Re-establish a fresh session as a best effort; if the room/participant is
	// actually gone, the rejoin below fails and surfaces the proper error.
	const token = this.currentRoomToken
	if (!token) {
		return
	}

	if (this._rejoinRoomAfterInvalidSession === token) {
		// prevent re-join loop
		console.error('Rejoining room with a new session failed, giving up', token)
		return
	}

	console.debug('Room join was rejected, attempting to rejoin with a new session', token)
	this._rejoinRoomAfterInvalidSession = token
	this.resumeId = null
	this.signalingRoomJoined = null
	// FIXME use _trigger() -> EventBus to emit payload instead of direct store usage
	store.dispatch('joinConversation', { token, rejoinFromSessionId: this.nextcloudSessionId }).catch((error) => {
		console.error('Failed to rejoin conversation with a new session', token, error)
	})
}

Signaling.Standalone.prototype.processErrorTokenExpired = function() {
	console.info('The signaling token is expired, need to update settings')

	if (!this._pendingUpdateSettingsPromise) {
		let pendingUpdateSettingsPromiseResolve
		this._pendingUpdateSettingsPromise = new Promise((resolve, reject) => {
			// The Promise executor is run even before the Promise constructor has
			// finished, so "this._pendingUpdateSettingsPromise" is not available
			// yet.
			pendingUpdateSettingsPromiseResolve = resolve
		})
		this._pendingUpdateSettingsPromise.resolve = pendingUpdateSettingsPromiseResolve
	}

	this._trigger('updateSettings')
}

Signaling.Standalone.prototype.requestOffer = function(sessionid, roomType, sid = undefined) {
	if (!this.hasFeature('mcu')) {
		console.warn("Can't request an offer without a MCU.")
		return
	}

	if (typeof (sessionid) !== 'string') {
		// Got a user object.
		sessionid = sessionid.sessionId || sessionid.sessionid
	}
	console.debug('Request offer from', sessionid, sid)
	this.doSend({
		type: 'message',
		message: {
			recipient: {
				type: 'session',
				sessionid,
			},
			data: {
				type: 'requestoffer',
				roomType,
				sid,
			},
		},
	})
}

Signaling.Standalone.prototype.sendOffer = function(sessionid, roomType) {
	// TODO(jojo): This should go away and "requestOffer" should be used
	// instead by peers that want an offer by the MCU. See the calling
	// location for further details.
	if (!this.hasFeature('mcu')) {
		console.warn("Can't send an offer without a MCU.")
		return
	}

	if (typeof (sessionid) !== 'string') {
		// Got a user object.
		sessionid = sessionid.sessionId || sessionid.sessionid
	}
	console.debug('Send offer to', sessionid)
	this.doSend({
		type: 'message',
		message: {
			recipient: {
				type: 'session',
				sessionid,
			},
			data: {
				type: 'sendoffer',
				roomType,
			},
		},
	})
}

export default Signaling
