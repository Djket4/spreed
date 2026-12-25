<!--
  - SPDX-FileCopyrightText: 2020 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
	<div
		id="call-container"
		:class="{
			'k7-alone': showEmptyCallView && !isSidebar && !k4.board,
			'k7-multi': callParticipantModels.length > 0 && !isSidebar && !screenSharingActive && !k4.board,
			'k4-selflost': k4SelfLost,
		}"
		@mousemove="debounceHandleMovement"
		@keydown="debounceHandleMovement"
		@mouseleave="hideOverlay">
		<ViewerOverlayCallView
			v-if="isViewerOverlay"
			:token="token"
			:model="promotedParticipantModel"
			:sharedData="promotedParticipantModel && sharedDatas[promotedParticipantModel.attributes.peerId]"
			:screens="screens"
			:localSharedData="localSharedData" />

		<template v-else>
			<EmptyCallView v-if="showEmptyCallView" :isSidebar="isSidebar" />

			<div id="videos" :class="{ 'is-sidebar': isSidebar }">
				<div
					v-if="showPromotedArea"
					class="video__promoted"
					:class="{ 'full-page': showFullPage }">
					<!-- Selected video override mode -->
					<VideoVue
						v-if="showSelectedVideo && selectedCallParticipantModel"
						:key="`promoted-${selectedVideoPeerId}`"
						:data-tile-session-id="selectedCallParticipantModel.attributes.nextcloudSessionId"
						:token="token"
						:model="selectedCallParticipantModel"
						:sharedData="sharedDatas[selectedVideoPeerId]"
						:showTalkingHighlight="false"
						:isFullPage="showFullPage"
						isGrid
						isBig
						@clickVideo="handleClickPinned" />

					<!-- Local Video Override mode (following own video) -->
					<LocalVideo
						v-else-if="showLocalVideo"
						ref="localVideo"
						:token="token"
						:localMediaModel="localMediaModel"
						:localCallParticipantModel="localCallParticipantModel"
						:isStripe="false"
						:isSidebar="false"
						isBig
						@clickVideo="handleClickPinned" />

					<!-- Screens -->
					<!-- Local screen -->
					<ScreenShare
						v-else-if="showLocalScreen"
						key="screen-local"
						:token="token"
						:localMediaModel="localMediaModel"
						:showVideoOverlay="showVideoOverlay"
						:sharedData="localSharedData"
						isBig />
					<!-- Remote or selected screen -->
					<ScreenShare
						v-else-if="(showRemoteScreen || showSelectedScreen) && shownRemoteScreenCallParticipantModel"
						:key="`screen-${shownRemoteScreenPeerId}`"
						:token="token"
						:callParticipantModel="shownRemoteScreenCallParticipantModel"
						:showVideoOverlay="showVideoOverlay"
						:sharedData="sharedDatas[shownRemoteScreenPeerId]"
						isBig />
					<!-- Several active speakers sharing the main area -->
					<SpeakersGrid
						v-else-if="showSpeakersGrid"
						:token="token"
						:models="promotedSpeakerModels"
						:sharedDatas="sharedDatas"
						:showVideoOverlay="showVideoOverlay"
						@selectVideo="handleSelectVideo" />
					<!-- Promoted "autopilot" mode -->
					<VideoVue
						v-else-if="promotedParticipantModel"
						:key="promotedVideoKey"
						:data-tile-session-id="promotedParticipantModel.attributes.nextcloudSessionId"
						:token="token"
						:model="promotedParticipantModel"
						:sharedData="sharedDatas[promotedParticipantModel.attributes.peerId]"
						:showTalkingHighlight="false"
						isGrid
						isBig
						:isFullPage="showFullPage"
						:isSidebar="isSidebar"
						@forcePromoteVideo="forcePromotedModel = $event" />
					<!-- presenter overlay -->
					<PresenterOverlay
						v-if="shouldShowPresenterOverlay"
						:token="token"
						:model="presenterModel"
						:sharedData="presenterSharedData"
						:isLocalPresenter="showLocalScreen"
						:localMediaModel="localMediaModel"
						:isCollapsed="!showPresenterOverlay"
						@click="toggleShowPresenterOverlay" />

					<div
						v-else-if="devMode && !isGrid"
						class="dev-mode-video--promoted">
						<img :alt="placeholderName(6)" :src="placeholderImage(6)">
						<VideoBottomBar
							:hasShadow="false"
							:model="placeholderModel(6)"
							:sharedData="placeholderSharedData(6)"
							:token="token"
							:participantName="placeholderName(6)"
							isBig />
					</div>
				</div>

				<!-- Stripe or fullscreen grid depending on `isGrid` -->
				<VideosGrid
					v-if="!isSidebar"
					:isStripe="showPromotedArea"
					:isRecording="isRecording"
					:token="token"
					:isOverlap="!callParticipantModels.length"
					:callParticipantModels="stripeParticipantModels"
					:screens="screens"
					:localMediaModel="localMediaModel"
					:localCallParticipantModel="localCallParticipantModel"
					:showVideoOverlay="showVideoOverlay"
					:sharedDatas="sharedDatas"
					v-bind="$attrs"
					@tileSize="k4OnTileSize"
					@tilePeers="k4OnTilePeers"
					@selectVideo="handleSelectVideo"
					@clickLocalVideo="handleClickLocalVideo" />

				<!-- ket4tec: k4draw. Доска на месте главной плитки -->
				<DrawBoard v-if="!isSidebar && k4.board" />

				<ReactionToaster
					v-if="supportedReactions?.length"
					:token="token"
					:supportedReactions="supportedReactions"
					:callParticipantModels="callParticipantModels" />

				<LiveTranscriptionRenderer
					v-if="isLiveTranscriptionEnabled"
					:token="token"
					:callParticipantModels="callParticipantModels" />

				<!-- Local video if sidebar -->
				<LocalVideo
					v-if="isSidebar && !showLocalVideo"
					ref="localVideo"
					class="local-video"
					:class="{ 'local-video--sidebar': isSidebar }"
					:fitVideo="true"
					:isStripe="true"
					:token="token"
					:localMediaModel="localMediaModel"
					:localCallParticipantModel="localCallParticipantModel"
					:isSidebar="isSidebar"
					@clickVideo="handleClickLocalVideo" />
			</div>

			<BottomBar v-if="!isRecording" :isSidebar="isSidebar" />
		</template>

		<!-- ket4tec (NAS_CLOUD#195 п.7): связь пропала у меня — один общий знак поверх приглушённого звонка -->
		<div v-if="k4SelfLost" class="k4-selflost-veil">
			<K4Reconnect title="Связь прервалась, возвращаю…" sub="Микрофон, камера и показ экрана вернутся как были" />
		</div>

		<!-- ket4tec (NAS_CLOUD#154): просьба организатора включить микрофон -->
		<!-- ket4tec (NAS_CLOUD#162 п.2): плашка живёт в общей стопке уведомлений #k7-toasts; без стопки — под верхней строкой по центру -->
		<Teleport to="#k7-toasts" :disabled="!k4HasStack">
			<div
				v-if="showAskUnmute"
				:ref="k4PinAsk"
				class="k4-ask-unmute k7-toast k7-toast-on"
				:class="{ 'k4-ask-unmute--solo': !k4HasStack }"
				role="alert">
				<!-- ket4tec (NAS_CLOUD#162 п.2): коротко, чтобы на телефоне было не больше двух строк -->
				<span>Включите микрофон</span>
				<button type="button" @click="acceptAskUnmute">
					{{ t('spreed', 'Unmute') }}
				</button>
				<button type="button" @click="declineAskUnmute">
					{{ t('spreed', 'Not now') }}
				</button>
			</div>
		</Teleport>
	</div>
</template>

<script>
import { showMessage } from '@nextcloud/dialogs'
import { emit, subscribe, unsubscribe } from '@nextcloud/event-bus'
import { loadState } from '@nextcloud/initial-state'
import { t } from '@nextcloud/l10n'
import debounce from 'debounce'
import { computed, provide, ref } from 'vue'
import BottomBar from './BottomBar.vue'
import SpeakersGrid from './Grid/SpeakersGrid.vue'
import VideosGrid from './Grid/VideosGrid.vue'
import DrawBoard from './k4draw/DrawBoard.vue' // ket4tec: k4draw
import EmptyCallView from './shared/EmptyCallView.vue'
import K4Reconnect from './shared/K4Reconnect.vue' // ket4tec
import LiveTranscriptionRenderer from './shared/LiveTranscriptionRenderer.vue'
import LocalVideo from './shared/LocalVideo.vue'
import PresenterOverlay from './shared/PresenterOverlay.vue'
import ReactionToaster from './shared/ReactionToaster.vue'
import ScreenShare from './shared/ScreenShare.vue'
import VideoBottomBar from './shared/VideoBottomBar.vue'
import VideoVue from './shared/VideoVue.vue'
import ViewerOverlayCallView from './shared/ViewerOverlayCallView.vue'
import { SIMULCAST } from '../../constants.ts'
import { fetchPeers } from '../../services/callsService.ts'
import { getTalkConfig } from '../../services/CapabilitiesManager.ts'
import { EventBus } from '../../services/EventBus.ts'
import { LOW_SCREEN, stripeOpenForced, useCallViewStore } from '../../stores/callView.ts'
import { useParticipantActivityStore } from '../../stores/participantActivity.ts'
import { useSettingsStore } from '../../stores/settings.ts'
import { calllog } from '../../utils/calllog.js'
import { k4log } from '../../utils/k4log.js'
import { k4stats } from '../../utils/k4stats.js'
import { callParticipantCollection, localCallParticipantModel, localMediaModel } from '../../utils/webrtc/index.js'
import RemoteVideoBlocker from '../../utils/webrtc/RemoteVideoBlocker.js'
import { placeholderImage, placeholderModel, placeholderName, placeholderSharedData } from './Grid/gridPlaceholders.ts'
import { createSpeakerHold } from './Grid/speakerHold.ts'
import { animateTilePromotion } from './Grid/tilePromotionTransition.ts'
import { state as k4, watchCall } from './k4draw/useDrawing.js' // ket4tec: k4draw
import { watchHeaderLinks, watchMove } from './k4move/useMove.js' // ket4tec (NAS_CLOUD#113)
import { watchStickers } from './k4stk/useStickers.js' // ket4tec: k4stk
import { k4net, mediaFlow, selfLost } from './shared/k4peer.js' // ket4tec (NAS_CLOUD#195)
import { setUpSpeakerSimulation, tearDownSpeakerSimulation } from './speakerSimulation.ts'
import { useActiveSpeakers } from './useActiveSpeakers.ts'
import { useWakeLock } from './useWakeLock.ts'

const serverVersion = loadState('core', 'config', {}).version ?? '29.0.0.0'

const isTouchDevice = () => window.matchMedia?.('(hover: none)').matches // ket4tec (NAS_CLOUD#153)

// Размер плитки в физических пикселях с гистерезисом; защиту звука применяет модель.
// При квадратном выходе FaceFrame 720 средний слой может быть 360 px.
const K4_HIGH_MIN_PX = 400
const K4_HYSTERESIS = 0.05

export default {
	name: 'CallView',

	components: {
		BottomBar,
		DrawBoard, // ket4tec: k4draw
		EmptyCallView,
		K4Reconnect,
		VideosGrid,
		LiveTranscriptionRenderer,
		LocalVideo,
		PresenterOverlay,
		ReactionToaster,
		ScreenShare,
		SpeakersGrid,
		VideoBottomBar,
		VideoVue,
		ViewerOverlayCallView,
	},

	props: {
		token: {
			type: String,
			required: true,
		},

		// Determines whether this component is used in the sidebar
		isSidebar: {
			type: Boolean,
			default: false,
		},

		// Determines whether this component is used in the recording view
		isRecording: {
			type: Boolean,
			default: false,
		},
	},

	setup(props) {
		// Prevent the screen from turning off
		useWakeLock()

		// For debug and screenshot purposes. Set to true to enable
		const devMode = ref(false)
		provide('CallView:devModeEnabled', devMode)
		const screenshotMode = ref(false)
		provide('CallView:screenshotModeEnabled', screenshotMode)
		const settingsStore = useSettingsStore()
		// If media settings was not used, we check the global config of default devices state here
		if (!settingsStore.showMediaSettings && settingsStore.startWithoutMedia) {
			localMediaModel.disableAudio()
			localMediaModel.disableVideo()
		}

		const participantActivityStore = useParticipantActivityStore()
		const callViewStore = useCallViewStore()

		const callParticipantModels = computed(() => {
			return callParticipantCollection.callParticipantModels
				.filter((callParticipantModel) => !callParticipantModel.attributes.internal || callParticipantModel.attributes.videoAvailable)
		})

		// Several speakers share the main area only in speaker view, and only
		// when asked for. The sidebar has a layout of its own.
		const isMultiSpeaker = computed(() => {
			return callViewStore.isMultiSpeaker && !callViewStore.isGrid && !props.isSidebar
		})

		const { promotedSessionIds } = useActiveSpeakers({
			callParticipantModels,
			enabled: isMultiSpeaker,
		})

		return {
			localMediaModel,
			localCallParticipantModel,
			callParticipantCollection,
			callParticipantModels,
			devMode,
			callViewStore,
			participantActivityStore,
			isMultiSpeaker,
			promotedSessionIds,
		}
	},

	data() {
		return {
			k4, // ket4tec: k4draw
			k4net, // ket4tec (NAS_CLOUD#195)
			k4HasStack: !!document.getElementById('k7-toasts'), // ket4tec (NAS_CLOUD#270 п.1)
			k4offline: !navigator.onLine,
			k4clock: Date.now(),
			k4localWas: false,
			k4downAt: null,
			screens: [],
			sharedDatas: {},
			raisedHandUnwatchers: {},
			speakingUnwatchers: {},
			heldSpeakerId: null, // ket4tec (NAS_CLOUD#159): крупный собеседник с удержанием
			screenUnwatchers: {},
			speakers: [],
			localSharedData: {
				screenVisible: true,
			},

			showPresenterOverlay: true,
			debounceFetchPeers: () => {},
			forcePromotedModel: null,
			// Videos controls and name
			showVideoOverlay: true,
			// Timer for the videos bottom bar
			showVideoOverlayTimer: null,
			debounceHandleMovement: () => {},
			k4TileCssHeight: 0, // ket4tec (NAS_CLOUD#375): CSS-высота плитки сетки из VideosGrid
			k4TileBig: false,
			k4VisiblePeers: [],
			k4TileDebounced: () => {},
		}
	},

	computed: {
		showAskUnmute() { // ket4tec (NAS_CLOUD#154)
			return !this.isSidebar && this.localCallParticipantModel.attributes.askUnmute && !this.localMediaModel.attributes.audioEnabled
		},

		promotedParticipantModel() {
			// Ensure at least one participant is always promoted to show in autopilot
			return this.forcePromotedModel
				// A single active speaker keeps the main area for itself, rather
				// than being the only tile of the speakers grid
				?? (this.showSpeakers ? this.promotedSpeakerModels[0] : undefined)
				// The shared data of a model is set from a watcher, so it may not
				// be there yet when this is evaluated right after the model was
				// added
				?? this.callParticipantModels.find((callParticipantModel) => this.sharedDatas[callParticipantModel.attributes.peerId]?.promoted)
				?? this.callParticipantModels[0]
		},

		// ket4tec (NAS_CLOUD#159): ключ крупной плитки не зависит от участника: смена говорящего «с видео на видео» оставляет тот же
		// VideoVue и тот же <video> (новый key давал новый элемент и проявление за 1 с из облака - чёрный экран). Меняется только
		// вид «есть кадр / нет кадра»: там нужен новый элемент, чтобы не держать чужой замерший кадр.
		promotedVideoKey() {
			const a = this.promotedParticipantModel?.attributes
			return `autopilot-${a?.videoAvailable && !a?.videoBlocked && a?.stream ? 'video' : 'avatar'}`
		},

		// The speakers currently sharing the main area, in the order they became
		// active
		promotedSpeakerModels() {
			return this.promotedSessionIds
				.map((sessionId) => this.callParticipantModels.find((model) => model.attributes.nextcloudSessionId === sessionId))
				.filter((model) => model !== undefined)
		},

		// Whether the active speakers rule the main area. Until somebody has
		// spoken there is none, and the single promoted participant is shown as
		// usual.
		showSpeakers() {
			return this.isMultiSpeaker
				&& !this.showSelectedVideo
				&& !this.showLocalVideo
				&& !this.showLocalScreen
				&& !this.showRemoteScreen
				&& !this.showSelectedScreen
				&& this.promotedSpeakerModels.length > 0
		},

		// Whether the main area is shared between several speakers. A lone
		// speaker is shown as the promoted participant instead, so that the
		// speaker they already were is not moved around for nothing.
		showSpeakersGrid() {
			return this.showSpeakers && this.promotedSpeakerModels.length > 1
		},

		// Whether the promoted area is shown next to the stripe, rather than the
		// grid taking the whole view
		showPromotedArea() {
			return this.devMode ? !this.isGrid : (!this.isGrid || !this.callParticipantModels.length)
		},

		// Session ids of the participant tiles shown in the promoted area, be it
		// the active speakers, a selected video or the promoted participant.
		//
		// A screen share holds no participant tile: the camera of whoever shares
		// it is only shown in the stripe, so nothing is taken out of it.
		promotedAreaSessionIds() {
			if (!this.showPromotedArea
				|| this.showLocalVideo
				|| this.showLocalScreen
				|| this.showRemoteScreen
				|| this.showSelectedScreen) {
				return []
			}

			if (this.showSelectedVideo) {
				return this.selectedCallParticipantModel
					? [this.selectedCallParticipantModel.attributes.nextcloudSessionId]
					: []
			}

			if (this.showSpeakersGrid) {
				return this.promotedSpeakerModels.map((model) => model.attributes.nextcloudSessionId)
			}

			return this.promotedParticipantModel
				? [this.promotedParticipantModel.attributes.nextcloudSessionId]
				: []
		},

		// Peer ids of the speakers actually shown in the main area, which deserve
		// the same video quality as a single promoted participant
		promotedSpeakerPeerIds() {
			if (!this.showSpeakers) {
				return new Set()
			}

			return new Set(this.promotedSpeakerModels.map((model) => model.attributes.peerId))
		},

		// The tiles of the stripe. Whoever is shown in the promoted area is taken
		// out of it, as they moved from the stripe into their slot rather than
		// being shown twice.
		stripeParticipantModels() {
			if (!this.promotedAreaSessionIds.length) {
				return this.callParticipantModels
			}

			const promoted = new Set(this.promotedAreaSessionIds)
			return this.callParticipantModels.filter((model) => !promoted.has(model.attributes.nextcloudSessionId))
		},

		callParticipantModelsWithScreen() {
			return this.callParticipantModels.filter((callParticipantModel) => callParticipantModel.attributes.screen)
		},

		localScreen() {
			return localMediaModel.attributes.localScreen
		},

		screenSharingActive() {
			return this.screens.length > 0
		},

		isViewerOverlay() {
			return this.callViewStore.isViewerOverlay
		},

		isGrid() {
			return this.callViewStore.isGrid && !this.isSidebar
		},

		selectedVideoPeerId() {
			return this.callViewStore.selectedVideoPeerId
		},

		selectedCallParticipantModel() {
			if (!this.showSelectedVideo || !this.selectedVideoPeerId) {
				return null
			}
			return this.callParticipantModels.find((callParticipantModel) => {
				return callParticipantModel.attributes.peerId === this.selectedVideoPeerId
			})
		},

		hasSelectedScreen() {
			return this.selectedVideoPeerId !== null && this.screens.includes(this.selectedVideoPeerId)
		},

		hasSelectedVideo() {
			return this.selectedVideoPeerId !== null && !this.screens.includes(this.selectedVideoPeerId)
		},

		// Whether the promoted video covers the whole call view, with the stripe
		// floating over it rather than taking room of its own. A promoted area
		// held by a single participant is laid out that way, and so is one with
		// nobody in it yet.
		// ket4tec (NAS_CLOUD#159): плавающей полосы поверх кадра больше нет, своя плитка - в общей ленте
		showFullPage() {
			return false
		},

		hasLocalVideo() {
			return this.localMediaModel.attributes.videoEnabled
		},

		hasLocalScreen() {
			return !!this.localMediaModel.attributes.localScreen
		},

		hasRemoteScreen() {
			return this.callParticipantModelsWithScreen.length > 0
		},
		// The following conditions determine what to show in the "Big container"
		// of the promoted view

		// Show selected video (other than local)
		showSelectedVideo() {
			return this.hasSelectedVideo && !this.showLocalVideo
		},

		showSelectedScreen() {
			return this.hasSelectedScreen && !this.showLocalVideo
		},

		// Shows the local video if selected
		showLocalVideo() {
			return false // ket4tec (NAS_CLOUD#159): своя камера никогда не крупная (и устаревшее закрепление 'local' не показываем)
		},

		// Show local screen
		showLocalScreen() {
			return this.hasLocalScreen && this.selectedVideoPeerId === null && this.screens[0] === localCallParticipantModel.attributes.peerId
		},

		// Show somebody else's screen. This will show the screen of the last
		// person that shared it.
		showRemoteScreen() {
			return this.shownRemoteScreenPeerId !== null && !this.showSelectedVideo && !this.showSelectedScreen
		},

		shownRemoteScreenPeerId() {
			if (!this.screenSharingActive || !this.hasRemoteScreen) {
				return null
			}

			if (this.screens.includes(this.selectedVideoPeerId)) {
				return this.selectedVideoPeerId
			}

			if (!this.hasSelectedScreen) {
				return this.screens[0]
			}

			return null
		},

		shownRemoteScreenCallParticipantModel() {
			if (!this.shownRemoteScreenPeerId) {
				return null
			}
			return this.callParticipantModels.find((callParticipantModel) => {
				return callParticipantModel.attributes.peerId === this.shownRemoteScreenPeerId
			})
		},

		// ket4tec (NAS_CLOUD#159): круглой камеры докладчика поверх экрана нет, его камера - квадрат в ленте
		shouldShowPresenterOverlay() {
			return false
		},

		presenterModel() {
			// Prioritize local screen over remote screen, if both are available (as in DOM order)
			return this.showLocalScreen ? this.localCallParticipantModel : this.shownRemoteScreenCallParticipantModel
		},

		presenterSharedData() {
			return this.showLocalScreen ? this.localSharedData : this.sharedDatas[this.shownRemoteScreenPeerId]
		},

		presenterVideoBlockerEnabled() {
			return this.sharedDatas[this.shownRemoteScreenPeerId]?.remoteVideoBlocker?.isVideoEnabled()
		},

		showEmptyCallView() {
			return !this.callParticipantModels.length && !this.screenSharingActive && !this.devMode
		},

		supportedReactions() {
			return getTalkConfig(this.token, 'call', 'supported-reactions')
		},

		isLiveTranscriptionEnabled() {
			return this.callViewStore.isLiveTranscriptionEnabled
		},

		// ket4tec (NAS_CLOUD#195 п.7): мой собственный peer (MCU) не соединён — как isNotConnected в LocalVideo
		k4localNotConn() {
			const a = this.localCallParticipantModel.attributes
			return a.peerNeeded && a.connectionState !== 'connected' && a.connectionState !== 'completed'
		},

		k4ControlOnly() {
			return !this.isSidebar && this.k4net.sigDown && !this.k4offline && !(this.k4localWas && this.k4localNotConn)
				&& !!this.k4net.downAt && this.k4clock - this.k4net.downAt < 15000
				&& mediaFlow(k4stats.peers, Math.max(Date.now(), this.k4clock)) === 'flowing'
		},

		k4SelfLost() {
			return !this.isSidebar && selfLost({
				sigDown: this.k4net.sigDown && !this.k4ControlOnly,
				offline: this.k4offline,
				localLost: this.k4localWas && this.k4localNotConn,
			})
		},
	},

	watch: {
		k4localNotConn: {
			immediate: true,
			handler(v) {
				if (!v) {
					this.k4localWas = true
				}
			},
		},

		k4SelfLost: {
			immediate: true,
			handler(v) {
				k4net.selfLost = v
				const peerId = this.localCallParticipantModel.attributes.peerId
				if (v) {
					this.k4downAt = { t: Date.now(), peerId }
				} else if (this.k4downAt) {
					calllog('reconnect', { ms: Date.now() - this.k4downAt.t, same: this.k4downAt.peerId === peerId ? 1 : 0 })
					this.k4downAt = null
				}
			},
		},

		'localCallParticipantModel.attributes.peerId': function(newValue, previousValue) {
			const index = this.screens.indexOf(previousValue)
			if (index !== -1) {
				this.screens[index] = newValue
			}
		},

		localScreen(localScreen) {
			this._setScreenAvailable(localCallParticipantModel.attributes.peerId, localScreen)
		},

		callParticipantModels(models) {
			this.updateDataFromCallParticipantModels(models)
			// Пересчитать качество при изменении участников.
			this.adjustSimulcastQuality()
		},

		isGrid() {
			this.adjustSimulcastQuality()
		},

		selectedVideoPeerId() {
			this.adjustSimulcastQuality()
		},

		// A speaker entering or leaving the promoted area is what promotes them,
		// so the flag is set from here rather than from `speakers`
		promotedSpeakerPeerIds() {
			this._setPromotedParticipant()
		},

		isMultiSpeaker() {
			this._setPromotedParticipant()
		},

		promotedAreaSessionIds(sessionIds, previousSessionIds) {
			// Runs before the grids are re-rendered, while the tiles are still
			// where they are about to move from
			animateTilePromotion(sessionIds, previousSessionIds ?? [])
		},

		heldSpeakerId() {
			this._setPromotedParticipant()
		},

		speakers: {
			deep: true,
			handler() {
				this._setPromotedParticipant()
			},
		},

		shownRemoteScreenPeerId(value) {
			if (value) {
				this._setPromotedParticipant()
			}
		},

		screens: {
			deep: true,
			handler() {
				this._setScreenVisible()
			},
		},

		callParticipantModelsWithScreen(newValue, previousValue) {
			// Everytime a new screen is shared, switch to promoted view
			if (newValue.length > previousValue.length) {
				this.callViewStore.startPresentation(this.token)
			} else if (newValue.length === 0 && previousValue.length > 0 && !this.hasLocalScreen && !this.selectedVideoPeerId) {
				// last screen share stopped and no selected video, restoring previous state
				this.callViewStore.stopPresentation(this.token)
			}
		},

		// ket4tec (NAS_CLOUD#159): начало показа - по наличию потока экрана, а не по плитке (при закреплённой камере showLocalScreen false)
		hasLocalScreen(hasLocalScreen) {
			// Everytime the local screen is shared, switch to promoted view
			if (hasLocalScreen) {
				this.callViewStore.startPresentation(this.token)
			} else if (this.callParticipantModelsWithScreen.length === 0 && !this.selectedVideoPeerId) {
				// last screen share stopped and no selected video, restoring previous state
				this.callViewStore.stopPresentation(this.token)
			}
		},

		hasLocalVideo(newValue) {
			if (this.selectedVideoPeerId === 'local') {
				if (!newValue) {
					this.unpin()
				}
			}
		},

		presenterVideoBlockerEnabled(value) {
			this.showPresenterOverlay = value
		},

		showEmptyCallView: {
			immediate: true,
			handler(value) {
				k4log('view.alone', { on: !!value })
				this.callViewStore.setIsEmptyCallView(value)
				this.$nextTick(() => window.dispatchEvent(new Event('k7-layout'))) // ket4tec (NAS_CLOUD#172)
			},
		},
	},

	created() {
		this.k4SpeakerHold = createSpeakerHold((peerId) => {
			this.heldSpeakerId = peerId
		}) // не реактивное
		this.k4handToasts = {} // ket4tec (NAS_CLOUD#264): sessionId → плашка «подняла руку», не реактивно
		// Ensure that data is properly initialized before mounting the
		// subviews.
		this.updateDataFromCallParticipantModels(this.callParticipantModels)
	},

	mounted() {
		this.k4clockTimer = setInterval(() => {
			this.k4clock = Date.now()
		}, 1000)
		this.k4WatchDpr() // ket4tec (NAS_CLOUD#375)
		this.k4WatchStack() // ket4tec (NAS_CLOUD#270 п.1)
		// ket4tec (NAS_CLOUD#108): поворот в альбом во время показа — полосу сворачиваем (слушатель в одном месте: CSS не знает про состояние стора и оставил бы дыру 150 px)
		this.k4lowMq = window.matchMedia?.(LOW_SCREEN)
		// ket4tec (NAS_CLOUD#195 п.5): обратно в портрет — полоса снова открыта (в портрете стрелки сворачивания нет)
		this.k4lowFn = (e) => this.callViewStore.presentationStarted && this.callViewStore.setCallViewMode({ token: this.token, isStripeOpen: !e.matches, clearLast: false })
		this.k4netFn = () => {
			this.k4offline = !navigator.onLine
		}
		window.addEventListener('online', this.k4netFn)
		window.addEventListener('offline', this.k4netFn)
		this.k4lowMq?.addEventListener?.('change', this.k4lowFn)
		this.debounceFetchPeers = debounce(this.fetchPeers, 1500)
		EventBus.on('refresh-peer-list', this.debounceFetchPeers)

		this.debounceHandleMovement = debounce(this.handleMovement, 100, { immediate: true })

		callParticipantCollection.on('remove', this._lowerHandWhenParticipantLeaves)

		subscribe('switch-screen-to-id', this._switchScreenToId)
		subscribe('k4-unpin-video', this.unpin) // ket4tec (NAS_CLOUD#153)

		if (OC.debug) {
			setUpSpeakerSimulation(this.token)
		}
		this.k4unwatch = watchCall() // ket4tec: k4draw — о доске узнаём без показа экрана
		this.k4stkUnwatch = watchStickers() // ket4tec: k4stk
		this.k4moveUnwatch = watchMove() // ket4tec (NAS_CLOUD#113)
		this.k4hdrUnwatch = watchHeaderLinks() // ket4tec (NAS_CLOUD#113)
		// ket4tec (NAS_CLOUD#103 п.48): на тач-устройствах iOS шлёт перед касанием mouseover/mousemove; плитки и оверлей звонка
		// меняют разметку на них, и Safari считает первое касание «наведением» — кнопка срабатывает со второго. Глотаем до Vue.
		if (window.matchMedia?.('(hover: none)').matches) {
			this.k7noHover = (e) => e.stopPropagation()
			;['mouseover', 'mouseenter', 'mousemove'].forEach((t) => this.$el.addEventListener(t, this.k7noHover, true))
		}
		// ket4tec (п.51): «Talk» в шапке Стола — полная загрузка страницы, звонок обрывался. Во время звонка остаёмся в нём.
		this.k7talkTab = (e) => {
			if (!e.target.closest?.('#k7 [data-s="talk"]')) {
				return
			}
			e.preventDefault()
			document.querySelector('#k7.k7-fo .k7-scrim')?.click()
		}
		document.addEventListener('click', this.k7talkTab, true)
	},

	beforeUnmount() {
		clearInterval(this.k4clockTimer)
		this.k4SpeakerHold.dispose()
		this.k4TileDebounced.clear?.()
		this.k4DprMq?.removeEventListener('change', this.k4DprFn)
		this.k4StackObs?.disconnect() // ket4tec (NAS_CLOUD#270 п.1)
		Object.keys(this.k4handToasts).forEach(this.k4hideHandToast) // ket4tec (NAS_CLOUD#264): звонок кончился — плашки «подняла руку» не висят
		this.k4lowMq?.removeEventListener?.('change', this.k4lowFn)
		window.removeEventListener('online', this.k4netFn)
		window.removeEventListener('offline', this.k4netFn)
		k4net.selfLost = false
		if (OC.debug) {
			tearDownSpeakerSimulation()
		}
		this.k4unwatch?.() // ket4tec: k4draw
		this.k4stkUnwatch?.() // ket4tec: k4stk
		this.k4moveUnwatch?.() // ket4tec (NAS_CLOUD#113)
		this.k4hdrUnwatch?.()
		document.removeEventListener('click', this.k7talkTab, true)

		this.debounceFetchPeers.clear?.()
		this.debounceHandleMovement.clear?.()
		this.callViewStore.setIsEmptyCallView(true)
		EventBus.off('refresh-peer-list', this.debounceFetchPeers)

		callParticipantCollection.off('remove', this._lowerHandWhenParticipantLeaves)

		unsubscribe('switch-screen-to-id', this._switchScreenToId)
		unsubscribe('k4-unpin-video', this.unpin)

		if (this.showVideoOverlayTimer !== null) {
			clearTimeout(this.showVideoOverlayTimer)
			this.showVideoOverlayTimer = null
		}
	},

	methods: {
		// ket4tec (NAS_CLOUD#161): запрос живёт в DOM от Vue — стопка облака (K7.stack) не должна его вытеснять или удалять:
		// k7act — «плашка с действием» (вытесняется последней), k7kill — пустой, удаляет его только Vue
		k4PinAsk(el) {
			if (el) {
				el.k7act = true
				el.k7kill = () => {}
			}
		},

		// ket4tec (NAS_CLOUD#270 п.1): стопка облака (toasts.js) может появиться позже CallView — ждём её и переносим плашку
		k4WatchStack() {
			this.k4HasStack = !!document.getElementById('k7-toasts')
			if (this.k4HasStack) {
				return
			}
			this.k4StackObs = new MutationObserver(() => {
				if (document.getElementById('k7-toasts')) {
					this.k4HasStack = true
					this.k4StackObs.disconnect()
					this.k4StackObs = null
				}
			})
			this.k4StackObs.observe(document.body, { childList: true, subtree: true })
		},

		t,
		declineAskUnmute() { // ket4tec (NAS_CLOUD#154)
			localCallParticipantModel.set('askUnmute', false)
		},

		acceptAskUnmute() { // ket4tec (NAS_CLOUD#154)
			localCallParticipantModel.set('askUnmute', false)
			if (!localMediaModel.attributes.audioAvailable) {
				emit('talk:media-settings:show')
				return
			}
			localMediaModel.enableAudio()
		},

		// Placeholder data for devMode and screenshotMode
		placeholderImage,
		placeholderName,
		placeholderModel,
		placeholderSharedData,
		/**
		 * Updates data properties that depend on the CallParticipantModels.
		 *
		 * The data contains some properties that can not be dynamically
		 * computed but that depend on the current CallParticipantModels, so
		 * this function adds and removes elements and watchers as needed based
		 * on the given CallParticipantModels.
		 *
		 * @param {Array} models the array of CallParticipantModels
		 */
		updateDataFromCallParticipantModels(models) {
			const addedModels = models.filter((model) => !this.sharedDatas[model.attributes.peerId])
			const removedModelIds = Object.keys(this.sharedDatas).filter((sharedDataId) => models.find((model) => model.attributes.peerId === sharedDataId) === undefined)

			removedModelIds.forEach((removedModelId) => {
				this.sharedDatas[removedModelId].remoteVideoBlocker.destroy()

				delete this.sharedDatas[removedModelId]

				this.speakingUnwatchers[removedModelId]()
				this.k4SpeakerHold.remove(removedModelId)
				// Not reactive, but not a problem
				delete this.speakingUnwatchers[removedModelId]

				this.screenUnwatchers[removedModelId]()
				// Not reactive, but not a problem
				delete this.screenUnwatchers[removedModelId]

				this.raisedHandUnwatchers[removedModelId]()
				// Not reactive, but not a problem
				delete this.raisedHandUnwatchers[removedModelId]

				const index = this.speakers.findIndex((speaker) => speaker.id === removedModelId)
				this.speakers.splice(index, 1)

				this._setScreenAvailable(removedModelId, false)
			})

			addedModels.forEach((addedModel) => {
				const sharedData = {
					promoted: false,
					remoteVideoBlocker: new RemoteVideoBlocker(addedModel),
					screenVisible: false,
				}

				this.sharedDatas[addedModel.attributes.peerId] = sharedData
				addedModel.k4VideoBlocker = sharedData.remoteVideoBlocker // ket4tec: k4draw — камера в пульте приложения

				// Not reactive, but not a problem
				this.speakingUnwatchers[addedModel.attributes.peerId] = this.$watch(function() {
					return addedModel.attributes.speaking
				}, function(speaking) {
					this._setSpeaking(addedModel.attributes.peerId, speaking)
				})

				this.speakers.push({
					id: addedModel.attributes.peerId,
					active: false,
				})

				// Not reactive, but not a problem
				this.screenUnwatchers[addedModel.attributes.peerId] = this.$watch(function() {
					return addedModel.attributes.screen
				}, function(screen) {
					this._setScreenAvailable(addedModel.attributes.peerId, screen)
				})

				// Not reactive, but not a problem
				this.raisedHandUnwatchers[addedModel.attributes.peerId] = this.$watch(function() {
					return addedModel.attributes.raisedHand
				}, function(raisedHand) {
					this._handleParticipantRaisedHand(addedModel, raisedHand)
				})

				this.adjustSimulcastQualityForParticipant(addedModel)
			})
		},

		_setSpeaking(peerId, speaking) {
			this.k4SpeakerHold.setSpeaking(peerId, speaking)
			if (speaking) {
				// Move the speaker to the first element of the list
				const index = this.speakers.findIndex((speaker) => speaker.id === peerId)
				const speaker = this.speakers[index]
				speaker.active = true
				this.speakers.splice(index, 1)
				this.speakers.unshift(speaker)

				return
			}

			// Set the speaker as not speaking
			const index = this.speakers.findIndex((speaker) => speaker.id === peerId)
			const speaker = this.speakers[index]
			speaker.active = false

			// Move the speaker after all the active speakers
			if (index === 0) {
				this.speakers.shift()

				const firstInactiveSpeakerIndex = this.speakers.findIndex((speaker) => !speaker.active)
				if (firstInactiveSpeakerIndex === -1) {
					this.speakers.push(speaker)
				} else {
					this.speakers.splice(firstInactiveSpeakerIndex, 0, speaker)
				}
			}
		},

		_handleParticipantRaisedHand(callParticipantModel, raisedHand) {
			const nickName = callParticipantModel.attributes.name || callParticipantModel.attributes.userId
			// ket4tec (NAS_CLOUD#264): плашка «подняла руку» уходит, когда рука опущена, участник вышел или звонок кончился
			const sid = callParticipantModel.attributes.nextcloudSessionId
			this.k4hideHandToast(sid)
			if (raisedHand?.state) {
				// sometimes the nick name is not available yet...
				this.k4handToasts[sid] = nickName
					? showMessage(t('spreed', '{nickName} raised their hand.', { nickName }))
					: showMessage(t('spreed', 'A participant raised their hand.'))
			}

			this.participantActivityStore.setParticipantHandRaised({
				sessionId: callParticipantModel.attributes.nextcloudSessionId,
				raisedHand,
			})
		},

		k4hideHandToast(sid) {
			this.k4handToasts[sid]?.hideToast()
			delete this.k4handToasts[sid]
		},

		_lowerHandWhenParticipantLeaves(callParticipantCollection, callParticipantModel) {
			this.k4hideHandToast(callParticipantModel.attributes.nextcloudSessionId)
			this.participantActivityStore.setParticipantHandRaised({
				sessionId: callParticipantModel.attributes.nextcloudSessionId,
				raisedHand: false,
			})
		},

		_setScreenAvailable(id, screen) {
			if (screen) {
				this.screens.unshift(id)

				return
			}

			const index = this.screens.indexOf(id)
			if (index !== -1) {
				this.screens.splice(index, 1)
			}
		},

		_setPromotedParticipant() {
			let promotedPeerIds = []

			if (this.screenSharingActive) {
				if (this.shownRemoteScreenPeerId) {
					promotedPeerIds = [this.shownRemoteScreenPeerId]
				}
			} else if (this.isMultiSpeaker) {
				// The promoted flag follows the promoted area rather than whoever
				// speaks: a speaker only moves up once they spoke long enough, and
				// promoting them as soon as they speak would mark a tile that is
				// still in the stripe as promoted.
				promotedPeerIds = this.promotedSpeakerModels.map((model) => model.attributes.peerId)
			} else if (this.heldSpeakerId) {
				// ket4tec (NAS_CLOUD#159): не speakers[0] - тот прыгал на любой короткий звук (_setSpeaking); тут говорящий 2 с подряд, затем последний говоривший
				promotedPeerIds = [this.heldSpeakerId]
			} else if (this.callParticipantModels.length) {
				// пока никто не прошёл удержание, крупно первый (promotedParticipantModel) - ему же флаг и качество HIGH
				promotedPeerIds = [this.callParticipantModels[0].attributes.peerId]
			}

			promotedPeerIds = promotedPeerIds.filter((peerId) => this.sharedDatas[peerId])

			// Ensure at least one participant is always promoted to show in autopilot
			if (promotedPeerIds.length) {
				Object.keys(this.sharedDatas).forEach((peerId) => {
					this.sharedDatas[peerId].promoted = promotedPeerIds.includes(peerId)
				})
			}

			this.adjustSimulcastQuality()
		},

		_switchScreenToId(id) {
			const index = this.screens.indexOf(id)
			if (index === -1) {
				return
			}

			if (this.callViewStore.presentationStarted) {
				this.callViewStore.setCallViewMode({
					token: this.token,
					isGrid: false,
					isStripeOpen: stripeOpenForced(), // ket4tec (NAS_CLOUD#108 п.1): полоса камер открыта — своя камера видна при показе и выборе
					clearLast: false,
				})
			} else {
				this.callViewStore.startPresentation(this.token)
			}
			this.callViewStore.setSelectedVideoPeerId(null)
			this.screens.splice(index, 1)
			this.screens.unshift(id)
		},

		_setScreenVisible() {
			this.localSharedData.screenVisible = false

			Object.values(this.sharedDatas).forEach((sharedData) => {
				sharedData.screenVisible = false
			})

			if (!this.screens.length) {
				return
			}

			if (this.screens[0] === this.localCallParticipantModel.attributes.peerId) {
				this.localSharedData.screenVisible = true

				return
			}

			this.sharedDatas[this.screens[0]].screenVisible = true
		},

		// ket4tec (NAS_CLOUD#153): единственный путь открепления (кнопка, клик, камера выключена)
		unpin() {
			this.callViewStore.unpinVideo(this.token, this.screens.length > 0)
		},

		// клик по закреплённой плитке (не по её кнопкам) снимает закрепление; на тач-устройствах только кнопка «Открепить»
		handleClickPinned(event) {
			if (!isTouchDevice() && !event?.target?.closest?.('button')) {
				this.unpin()
			}
		},

		handleSelectVideo(peerId) {
			if (this.isSidebar) {
				return
			}
			if (peerId === this.selectedVideoPeerId) {
				if (!isTouchDevice()) {
					this.unpin()
				}
				return
			}
			this.callViewStore.setSelectedVideoPeerId(peerId)
			this.callViewStore.setCallViewMode({
				token: this.token,
				isGrid: false,
				isStripeOpen: stripeOpenForced(), // ket4tec (NAS_CLOUD#108 п.1): полоса камер открыта — своя камера видна при показе и выборе
				clearLast: false,
			})
		},

		handleClickLocalVideo() {
			// ket4tec (NAS_CLOUD#159): своя камера не закрепляется — иначе она показана дважды (крупно и в ряду «Вы»)
		},

		async fetchPeers() {
			// The recording participant does not have a Nextcloud session, so
			// it can not fetch the peers. This should not be a problem, as all
			// the needed data for the recording should be (eventually)
			// available in the signaling data.
			if (this.isRecording) {
				return
			}

			const token = this.token
			try {
				const response = await fetchPeers(token)
				this.$store.dispatch('purgePeersStore')

				response.data.ocs.data.forEach((peer) => {
					this.$store.dispatch('addPeer', {
						token,
						peer,
					})
				})
			} catch (exception) {
				// Just means guests have no name, so don't error …
				console.error(exception)
			}
		},

		// ket4tec (NAS_CLOUD#375): перенос окна на монитор с другим DPR может сохранить CSS-высоту плитки (tileSize не придёт):
		// слушаем смену resolution и пересчитываем тем же дебаунсом, затем подписываемся на новый DPR
		k4WatchDpr() {
			this.k4DprMq?.removeEventListener('change', this.k4DprFn)
			this.k4DprMq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
			this.k4DprFn = () => {
				this.k4OnTileSize(this.k4TileCssHeight)
				this.k4WatchDpr()
			}
			this.k4DprMq?.addEventListener('change', this.k4DprFn)
		},

		k4OnTilePeers(peers) {
			this.k4VisiblePeers = peers
			this.adjustSimulcastQuality()
		},

		// ket4tec (NAS_CLOUD#375): высота плитки из VideosGrid; пересчёт слоя с дебаунсом и гистерезисом
		k4OnTileSize(height) {
			this.k4TileCssHeight = height
			if (!this.k4TileDebounced.clear) {
				this.k4TileDebounced = debounce(() => {
					const phys = this.k4TileCssHeight * (window.devicePixelRatio || 1)
					const limit = K4_HIGH_MIN_PX * (this.k4TileBig ? 1 - K4_HYSTERESIS : 1 + K4_HYSTERESIS)
					const big = phys > limit
					if (big !== this.k4TileBig) {
						this.k4TileBig = big
						this.adjustSimulcastQuality()
					}
				}, 300)
			}
			this.k4TileDebounced()
		},

		adjustSimulcastQuality() {
			this.callParticipantModels.forEach((callParticipantModel) => {
				this.adjustSimulcastQualityForParticipant(callParticipantModel)
			})
		},

		adjustSimulcastQualityForParticipant(callParticipantModel) {
			// Always use the high temporal layer, as a low frame rate can look
			// bad specially with a low number of participants.
			if (this.isGrid) {
				// Число участников не определяет размер текущей страницы сетки.
				const visible = this.k4VisiblePeers.includes(callParticipantModel.attributes.peerId)
				callParticipantModel.setSimulcastVideoQuality(this.k4TileBig && visible ? SIMULCAST.HIGH : SIMULCAST.MEDIUM, SIMULCAST.HIGH)
			} else if (this.sharedDatas[callParticipantModel.attributes.peerId]?.promoted
				|| callParticipantModel === this.promotedParticipantModel // ket4tec (NAS_CLOUD#159): одна точка истины - кто показан крупно
				|| this.selectedVideoPeerId === callParticipantModel.attributes.peerId
				|| this.promotedSpeakerPeerIds.has(callParticipantModel.attributes.peerId)) {
				callParticipantModel.setSimulcastVideoQuality(SIMULCAST.HIGH, SIMULCAST.HIGH)
			} else {
				callParticipantModel.setSimulcastVideoQuality(SIMULCAST.LOW, SIMULCAST.HIGH)
			}
		},

		isModelWithVideo(callParticipantModel) {
			if (!callParticipantModel) {
				return false
			}
			return callParticipantModel.attributes.videoAvailable
				&& this.sharedDatas[callParticipantModel.attributes.peerId].remoteVideoBlocker.isVideoEnabled()
				&& (typeof callParticipantModel.attributes.stream === 'object')
		},

		toggleShowPresenterOverlay() {
			if (!this.showLocalScreen && !this.presenterVideoBlockerEnabled) {
				this.sharedDatas[this.shownRemoteScreenPeerId].remoteVideoBlocker.setVideoEnabled(true)
			} else {
				this.showPresenterOverlay = !this.showPresenterOverlay
			}
		},

		handleMovement() {
			if (this.showVideoOverlayTimer !== null) {
				clearTimeout(this.showVideoOverlayTimer)
			}
			this.showVideoOverlay = true
			this.showVideoOverlayTimer = setTimeout(() => {
				this.showVideoOverlay = false
				this.showVideoOverlayTimer = null
			}, 5_000)
		},

		hideOverlay() {
			if (this.showVideoOverlayTimer !== null) {
				clearTimeout(this.showVideoOverlayTimer)
				this.showVideoOverlayTimer = null
			}
			this.showVideoOverlay = false
		},
	},
}
</script>

<style lang="scss" scoped>

@use '../../assets/variables.scss' as *;

.k4-ask-unmute { // ket4tec (NAS_CLOUD#162 п.2): вид кнопок — от плашек облака; тут только раскладка
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 8px 12px;
	@media (max-width: 700px) { // телефон: текст строкой, под ним обе кнопки поровну
		> span { flex: 1 0 100%; text-align: center; }
		> button { flex: 1 1 0; }
	}
}

.k4-ask-unmute--solo { // ket4tec (NAS_CLOUD#154, #162 п.2): запасной вид, когда стопки нет
	button {
		padding: 8px 16px;
		border: 0;
		border-radius: 8px;
		background: var(--color-primary-element);
		color: var(--color-primary-element-text);
		font-weight: bold;
		cursor: pointer;
	}
	position: fixed;
	top: var(--k7-toast-top, 70px);
	left: 50%;
	transform: translateX(-50%);
	z-index: 10000;
	max-width: calc(100vw - 24px);
	padding: 10px 14px;
	border-radius: 12px;
	background: #2b2527;
	color: #fff;
	box-shadow: 0 2px 16px rgba(0, 0, 0, .5);
}

#call-container {
	width: 100%;
	height: 100%;
	background-color: $color-call-background;
	--grid-gap: calc(var(--default-grid-baseline) * 2);
	--top-bar-height: 51px;
	--wrapper-padding: calc(var(--default-grid-baseline) * 2.5);
	--bottom-bar-height: calc(var(--default-clickable-area) + var(--wrapper-padding) * 2);
	// For sidebar integrations: show container in a 16/9 proportion (+ top/bottom bar) based on the sidebar width
	--sidebar-container-height: calc(56.25% + var(--top-bar-height) + var(--bottom-bar-height));
}

#videos {
	position: absolute;
	width: 100%;
	// ket4tec (NAS_CLOUD#162 п.2): --k7-call-top = низ верхней строки + полоса под плашку уведомления (main.js)
	height: calc(100% - (var(--k7-call-top, var(--top-bar-height)) + var(--bottom-bar-height)));
	top: var(--k7-call-top, var(--top-bar-height));
	overflow: hidden;
	display: flex;
	justify-content: space-around;
	align-items: flex-end;
	flex-direction: column;
	padding-inline: var(--wrapper-padding);

	&.is-sidebar {
		width: 100%;
		height: 100%;
		inset: 0;
		padding: 0;

		:deep(.video-container-big) {
			width: 100%;
			height: 100%;
			padding: 0;
			border-radius: 0;
		}
	}
}

.video__promoted {
	position: relative;
	height: 100%;
	width: 100%;
	min-height: 0;

	&.full-page {
		// force the promoted remote or local video to cover the whole call view
		// doesn't affect screen shares, as it's a different MediaStream
		position: static;
	}

	.dev-mode-video--promoted {
		position: absolute;
		width: 100%;
		height: 100%;
		display: flex;
		justify-content: center;
	}

	.dev-mode-video--promoted img {
		position: absolute;
		height: 100%;
		aspect-ratio: 4 / 3;
		object-fit: cover;
		border-radius: var(--border-radius-element, calc(var(--default-clickable-area) / 2));
	}
}

.local-video {
	position: absolute;
	inset-inline-end: 0;
	bottom: 0;
	width: fit-content;
	max-width: 300px;
	max-height: 250px;

	&--sidebar {
		max-width: 150px;
		max-height: 100px;
		bottom: var(--bottom-bar-height);
		margin: var(--default-grid-baseline);
	}
}

#videos.hidden {
	display: none;
}

:deep(video) {
	z-index: 0;
	/* default filter for slightly better look */
	/* Disabled for now as it causes a huuuuge performance drop.
	 CPU usage is more than halved without this.
	 -webkit-filter: contrast(1.1) saturate(1.1) sepia(.1);
	 filter: contrast(1.1) saturate(1.1) sepia(.1);
	 */
	vertical-align: top; /* fix white line below video */
}

#videos :deep(video) {
	padding: 0;
}

</style>

<!-- ket4tec: «Стол» v7, вид звонка (глобальный, не scoped: звонок, панель, плитки, вход) -->
<style lang="scss" src="./k7call.scss"></style>
