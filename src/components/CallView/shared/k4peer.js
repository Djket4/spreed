/**
 * ket4tec (NAS_CLOUD#195): кто без связи — участник или я сам.
 * Участник без связи → шум «NO SIGNAL» в его плитке; я без связи → одна общая плашка «Переподключаемся…».
 */
import { reactive, ref } from 'vue'
import { k4stats } from '../../../utils/k4stats.js'
import { ConnectionState } from '../../../utils/webrtc/models/CallParticipantModel.js'

/**
 * Связь с участником была и пропала (та же логика, что раньше вела K4Reconnect в VideoVue).
 *
 * @param {object} a attributes модели участника
 * @return {boolean}
 */
export function peerLost(a) {
	if (!a?.connectedAtLeastOnce) {
		return false
	}
	const s = a.connectionState
	const connected = s === ConnectionState.CONNECTED || s === ConnectionState.COMPLETED
	// isDisconnected (включая failed-no-restart) || isReconnecting — как в VideoVue
	const disconnected = !connected && s !== ConnectionState.NEW && s !== ConnectionState.CHECKING
	const reconnecting = !a.initialConnection && ((a.negotiating && !connected) || !!a.connecting)
	return disconnected || reconnecting
}

/**
 * ket4tec (NAS_CLOUD#183): участник пропал со связью — соединение потеряно, от него не идёт ни один заявленный поток
 * (с HPB моё соединение идёт до сервера, а не до участника, и при его обрыве остаётся «connected»),
 * или плитка уже держится после его ухода («призрак», webrtc.js).
 *
 * @param {object} a attributes модели участника
 * @return {boolean}
 */
export function peerGone(a) {
	return !!a?.k4ghost || peerLost(a) || !!k4stats.peers[a?.peerId]?.warn?.some((w) => w.w === 'stall')
}

/**
 * Связь пропала у меня: сигнальный сервер отвалился, браузер офлайн или мой собственный peer не соединён.
 * Пропавшие собеседники — это их шум «NO SIGNAL», а не мой знак, даже если пропали все: свой сокет жив — связь у меня есть.
 *
 * @param {object} p
 * @param {boolean} [p.sigDown] сигнальный сокет закрыт
 * @param {boolean} [p.offline] navigator.onLine === false
 * @param {boolean} [p.localLost] мой peer (MCU/own) был соединён и потерян
 * @return {boolean}
 */
export function selfLost({ sigDown = false, offline = false, localLost = false } = {}) {
	return sigDown || offline || localLost
}

/**
 * Only a fresh positive delta for every expected remote stream proves flow.
 *
 * @param {object} peers Current measured peers
 * @param {number} now Current timestamp
 * @return {string} Flow state
 */
export function mediaFlow(peers, now = Date.now()) {
	const remote = Object.entries(peers).filter(([id]) => id !== 'local').map(([, p]) => p)
	if (!remote.length) {
		return 'unknown'
	}
	let expected = 0
	for (const p of remote) {
		if (!p.at || now - p.at > 5000 || now < p.at) {
			return 'unknown'
		}
		for (const [available, bytes] of [[p.audioAvailable, p.ab], [p.videoAvailable && !p.videoBlocked, p.vb]]) {
			if (available) {
				expected++
				if (bytes === 0) {
					return 'lost'
				}
				if (bytes === null || bytes === undefined) {
					return 'unknown'
				}
			}
		}
	}
	return expected ? 'flowing' : 'unknown'
}

/** Общее состояние сети звонка: sigDown пишет signaling.js, selfLost — CallView. */
export const k4net = reactive({ sigDown: false, downAt: null, selfLost: false })

/**
 * Кнопки плитки по тапу: первый тап показывает, второй или 3 с — прячут.
 *
 * @param {number} [ms]
 */
export function useTapReveal(ms = 3000) {
	const shown = ref(false)
	let timer = null
	const hide = () => {
		clearTimeout(timer)
		timer = null
		shown.value = false
	}
	const toggle = () => {
		if (shown.value) {
			hide()
			return
		}
		shown.value = true
		timer = setTimeout(hide, ms)
	}
	return { shown, toggle, hide }
}

/**
 * Размер квадрата полосы на телефоне (вариант «Б»): 3 в ряд, до 3 человек — 120, больше — 110;
 * видно не больше двух рядов, дальше полоса листается.
 *
 * @param {number} n плиток в полосе
 * @return {{ sq: number, rows: number }}
 */
export function phoneStrip(n) {
	return { sq: n <= 3 ? 120 : 110, rows: Math.min(Math.max(Math.ceil(n / 3), 1), 2) }
}
