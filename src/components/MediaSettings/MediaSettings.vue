<!--
  - SPDX-FileCopyrightText: 2021 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
	<component
		:is="isDialog ? 'NcModal' : 'div'"
		v-if="show"
		:size="isDialog ? 'large' : undefined"
		:labelId="isDialog ? dialogHeaderId : undefined"
		:noClose="hideCloseButton"
		:closeOnClickOutside="isDialog && !hideCloseButton"
		@close="handleDialogClose">
		<div class="media-settings" :class="{ 'k7-phone-setup': phoneSetup, 'k7-mobile-entry': phoneSetup && isBeforeJoinCall, 'k7-mobile-devices': phoneSetup && isInCall }">
			<h2
				v-if="isDialog"
				:id="dialogHeaderId"
				class="media-settings__title nc-dialog-alike-header">
				{{ isPhone ? (phoneSetup && conversation?.displayName ? conversation.displayName : 'Устройства') : t('spreed', 'Check devices') }}
			</h2>
			<!-- Recording warning. ket4tec (NAS_CLOUD#289): только когда нужно согласие — без него войти нельзя; просто «записывается» не показываем -->
			<NcNoteCard
				v-if="showRecordingWarning && isRecordingConsentRequired"
				:class="{ 'media-settings__recording-warning--mobile': isMobile }"
				type="warning">
				<p v-if="isCurrentlyRecording">
					<strong>{{ t('spreed', 'The call is being recorded.') }}</strong>
				</p>
				<p v-else>
					<strong>{{ t('spreed', 'The call might be recorded.') }}</strong>
				</p>
				<template v-if="isRecordingConsentRequired">
					<p>
						{{ t('spreed', 'The recording might include your voice, video from camera, and screen share. Your consent is required before joining the call.') }}
					</p>
					<NcCheckboxRadioSwitch
						class="checkbox--warning"
						:modelValue="recordingConsentGiven"
						@update:modelValue="setRecordingConsentGiven">
						{{ t('spreed', 'Give consent to the recording of this call') }}
					</NcCheckboxRadioSwitch>
				</template>
			</NcNoteCard>
			<div class="media-settings__content" :class="{ 'media-settings__content--mobile': isMobile }">
				<!-- Preview -->
				<div class="media-settings__preview">
					<video
						v-show="showVideo"
						ref="video"
						class="preview__video"
						:class="{ 'preview__video--mirrored': isMirrored, 'preview__video--in': pvIn }"
						disablePictureInPicture
						tabindex="-1"
						@playing="pvIn = showVideo"
						@loadeddata="pvIn = showVideo" />
					<!-- ket4tec (NAS_CLOUD#172): копия последнего кадра гаснет при выключении камеры, под ней уже живое облако -->
					<canvas ref="pvSnap" class="preview__video preview__snap" aria-hidden="true" />
					<NcButton
						v-if="showVideo"
						variant="secondary"
						class="media-settings__preview-mirror"
						:title="mirrorToggleLabel"
						:aria-label="mirrorToggleLabel"
						@click="isMirrored = !isMirrored">
						<template #icon>
							<IconReflectHorizontal :size="20" />
						</template>
					</NcButton>
					<div class="preview__novideo">
						<!-- ket4tec (NAS_CLOUD#172, Андрей 16.11): без камеры — то же облако, что на плитке в звонке.
							Всегда под видео (не v-show): при выключении камеры облако уже собрано и крутится, без пустого кадра -->
						<K4Face
							:stream="audioStream"
							:on="!!audioOn"
							:seed="actorStore.actorId ? actorStore.actorType + '/' + actorStore.actorId : (displayName || '?')"
							:token="token" />
					</div>

					<p v-if="cameraNoticeText" class="preview__notice" role="status">
						{{ cameraNoticeText }}
					</p>

					<!-- Audio and video toggles -->
					<div class="media-settings__toggles">
						<!-- Audio toggle -->
						<NcButton
							v-if="!audioStreamError"
							variant="tertiary"
							:title="audioButtonTitle"
							:aria-label="audioButtonTitle"
							:disabled="!audioPreviewAvailable"
							@click="toggleAudio">
							<template #icon>
								<VolumeIndicator
									:audioPreviewAvailable="audioPreviewAvailable"
									:audioEnabled="audioOn"
									:currentVolume="currentVolume"
									:volumeThreshold="currentThreshold"
									overlayMutedColor="#888888" />
							</template>
						</NcButton>
						<NcPopover
							v-else
							:title="t('spreed', 'Show more info')"
							noFocusTrap>
							<template #trigger>
								<NcButton
									variant="error"
									:aria-label="t('spreed', 'Audio is not available')">
									<template #icon>
										<NcIconSvgWrapper :svg="IconMicrophoneOffOutline" :size="20" />
									</template>
								</NcButton>
							</template>
							<template #default>
								<p class="media-settings__device-error">
									{{ audioStreamErrorMessage }}
								</p>
							</template>
						</NcPopover>

						<MediaDevicesSelector
							v-if="phoneSetup"
							compact
							kind="audioinput"
							:muted="!audioOn"
							:devices="devices"
							:deviceId="audioInputId"
							@refresh="updateDevices"
							@update:deviceId="handleAudioInputIdChange" />

						<!-- Video toggle -->
						<NcButton
							v-if="!videoStreamError"
							variant="tertiary"
							:title="videoButtonTitle"
							:aria-label="videoButtonTitle"
							:disabled="!videoPreviewAvailable"
							@click="toggleVideo">
							<template #icon>
								<IconVideo v-if="videoOn" :size="20" />
								<IconVideoOffOutline v-else :size="20" />
							</template>
						</NcButton>
						<NcPopover
							v-else
							:title="t('spreed', 'Show more info')"
							noFocusTrap>
							<template #trigger>
								<NcButton
									variant="error"
									:aria-label="t('spreed', 'Video is not available')">
									<template #icon>
										<IconVideoOffOutline :size="20" />
									</template>
								</NcButton>
							</template>
							<template #default>
								<p class="media-settings__device-error">
									{{ videoStreamErrorMessage }}
								</p>
							</template>
						</NcPopover>
						<MediaDevicesSelector
							v-if="phoneSetup"
							compact
							kind="videoinput"
							:muted="!videoOn"
							:devices="devices"
							:deviceId="videoInputId"
							@refresh="updateDevices"
							@update:deviceId="handleVideoInputIdChange" />
						<template v-if="phoneSetup">
							<MediaDevicesSpeakerTest :disabled="!!audioStreamError" />
							<MediaDevicesSelector
								compact
								kind="audiooutput"
								:enabled="audioOutputSupported"
								:devices="audioOutputDevices"
								:deviceId="audioOutputId"
								@refresh="updateDevices"
								@update:deviceId="handleAudioOutputIdChange" />
						</template>
					</div>
				</div>
				<div class="media-settings__settings">
					<div class="media-settings__fields">
						<!-- Tab panels -->
						<FaceFrameSelector v-if="phoneSetup" compact :disabled="!showVideo || !!videoStreamError" />
						<MediaSettingsTabs v-else v-model:active="tabContent" :tabs="tabs">
							<template #tab-panel:devices>
								<MediaDevicesSelector
									kind="audioinput"
									:devices="devices"
									:deviceId="audioInputId"
									@refresh="updateDevices"
									@update:deviceId="handleAudioInputIdChange" />
								<MediaDevicesSelector
									kind="videoinput"
									:devices="devices"
									:deviceId="videoInputId"
									@refresh="updateDevices"
									@update:deviceId="handleVideoInputIdChange" />
								<!-- ket4tec NAS_CLOUD#172: без доступной камеры кадрировать нечего -->
								<FaceFrameSelector v-if="!videoStreamError && devices.some((d) => d.kind === 'videoinput')" />
								<MediaDevicesSelector
									v-if="audioOutputSupported"
									kind="audiooutput"
									:devices="audioOutputDevices"
									:deviceId="audioOutputId"
									@refresh="updateDevices"
									@update:deviceId="handleAudioOutputIdChange">
									<template #extraAction>
										<MediaDevicesSpeakerTest :disabled="!!audioStreamError" />
									</template>
								</MediaDevicesSelector>
								<NcButton
									variant="tertiary"
									wide
									@click="openAdvancedSettings">
									<template #icon>
										<IconTune :size="20" />
									</template>
									{{ t('spreed', 'Microphone settings') }}
								</NcButton>
							</template>

							<template #tab-panel:backgrounds>
								<VideoBackgroundEditor
									class="media-settings__tab"
									:token="token"
									:skipBlurVirtualBackground="skipBlurVirtualBackground"
									@updateBackground="handleUpdateVirtualBackground" />
							</template>
						</MediaSettingsTabs>

						<!-- Guest display name setting-->
						<!-- ket4tec (NAS_CLOUD#161): до звонка имя — поле на странице; здесь только в звонке или если имя было пусто при открытии -->
						<!-- #172: в звонке имени, «Придумать» и «Войти» нет — это проверка устройств, не вход -->
						<SetGuestUsername v-if="isGuest && !isInCall && (k4NameEmpty || (isPhone && isBeforeJoinCall))" compact />

						<!-- ket4tec (NAS_CLOUD#156): «начать запись сразу» убрана у всех, isRecordingFromStart всегда false -->
						<!-- Notify call option-->
						<NcCheckboxRadioSwitch
							v-if="false && showNotifyCallOption /* ket4tec v7: без «Уведомить всех» */"
							v-model="notifyCall"
							type="switch"
							class="checkbox"
							@update:modelValue="setNotifyCall">
							{{ t('spreed', 'Notify all participants about this call') }}
						</NcCheckboxRadioSwitch>

						<!-- ket4tec 9Б п.26: бледная кнопка без причины непонятна; имя ввели — подсказка прячется, но место держит (#172: превью не прыгает) -->
						<p
							v-if="isBeforeJoinCall && isGuest"
							class="k4-join-hint"
							:style="guestNameStore.guestUserName.length ? { visibility: 'hidden' } : null"
							:aria-hidden="guestNameStore.guestUserName.length ? 'true' : null">
							Введите имя, чтобы войти
						</p>
					</div>
					<!-- #172: в звонке место кнопки занято всегда — превью не меняет размер, когда она появляется; вид как у «Начать звонок» -->
					<NcButton
						v-if="showUpdateChangesButton || isInCall"
						class="action-button k4-apply"
						:disabled="!phoneSetup && !showUpdateChangesButton"
						:style="phoneSetup || showUpdateChangesButton ? null : { visibility: 'hidden' }"
						@click="closeModalAndApplySettings">
						{{ phoneSetup ? 'Вернуться в звонок' : isDeviceCheck ? t('spreed', 'Save') : t('spreed', 'Apply settings') }}
					</NcButton>
					<!-- Join call -->
					<CallButton
						v-if="isBeforeJoinCall"
						class="action-button"
						isMediaSettings
						:disabled="disabledCallButton"
						:recordingConsentGiven="recordingConsentGiven"
						:silentCall="!notifyCall" />
				</div>
			</div>
		</div>
	</component>
</template>

<script>
import { subscribe, unsubscribe } from '@nextcloud/event-bus'
import { t } from '@nextcloud/l10n'
import { useHotKey } from '@nextcloud/vue/composables/useHotKey'
import { useIsMobile } from '@nextcloud/vue/composables/useIsMobile'
import { spawnDialog } from '@nextcloud/vue/functions/dialog'
import { computed, h, markRaw, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import NcActionButton from '@nextcloud/vue/components/NcActionButton'
import NcActions from '@nextcloud/vue/components/NcActions'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcCheckboxRadioSwitch from '@nextcloud/vue/components/NcCheckboxRadioSwitch'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import NcModal from '@nextcloud/vue/components/NcModal'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPopover from '@nextcloud/vue/components/NcPopover'
import IconCogOutline from 'vue-material-design-icons/CogOutline.vue'
import IconReflectHorizontal from 'vue-material-design-icons/ReflectHorizontal.vue'
import IconTune from 'vue-material-design-icons/Tune.vue'
import IconVideo from 'vue-material-design-icons/Video.vue' // Filled for better indication
import IconVideoOffOutline from 'vue-material-design-icons/VideoOffOutline.vue'
import K4Face from '../CallView/shared/k4face/K4Face.vue' // ket4tec
import SetGuestUsername from '../SetGuestUsername.vue'
import CallButton from '../TopBar/CallButton.vue'
import VolumeIndicator from '../UIShared/VolumeIndicator.vue'
import AdvancedAudioDialog from './AdvancedAudioDialog.vue'
import FaceFrameSelector from './FaceFrameSelector.vue'
import MediaDevicesSelector from './MediaDevicesSelector.vue'
import MediaDevicesSpeakerTest from './MediaDevicesSpeakerTest.vue'
import MediaSettingsTabs from './MediaSettingsTabs.vue'
import VideoBackgroundEditor from './VideoBackgroundEditor.vue'
import IconMicrophoneOffOutline from '../../../img/material-icons/microphone-off-outline.svg?raw'
import IconBackground from '../../../img/material-icons/replace-background.svg?raw'
import { useDevices } from '../../composables/useDevices.js'
import { useGetToken } from '../../composables/useGetToken.ts'
import { useIsInCall } from '../../composables/useIsInCall.js'
import { ATTENDEE, AVATAR, CALL, CONFIG, CONVERSATION, PARTICIPANT, VIRTUAL_BACKGROUND } from '../../constants.ts'
import BrowserStorage from '../../services/BrowserStorage.js'
import { getTalkConfig } from '../../services/CapabilitiesManager.ts'
import { useActorStore } from '../../stores/actor.ts'
import { useGuestNameStore } from '../../stores/guestName.ts'
import { useSettingsStore } from '../../stores/settings.ts'
import { isClassifiedConversation } from '../../utils/conversation.ts'
import { localMediaModel } from '../../utils/webrtc/index.js'

const supportStartWithoutMedia = getTalkConfig('local', 'call', 'start-without-media') !== undefined
const supportDefaultBlurVirtualBackground = getTalkConfig('local', 'call', 'blur-virtual-background') !== undefined

const disableKeyboardShortcuts = OCP.Accessibility.disableKeyboardShortcuts()

export default {
	name: 'MediaSettings',

	components: {
		CallButton,
		MediaDevicesSelector,
		MediaDevicesSpeakerTest,
		MediaSettingsTabs,
		NcActionButton,
		NcActions,
		NcButton,
		NcCheckboxRadioSwitch,
		NcIconSvgWrapper,
		NcModal,
		NcPopover,
		NcNoteCard,
		K4Face,
		FaceFrameSelector,
		VideoBackgroundEditor,
		VolumeIndicator,
		SetGuestUsername,
		// Icons
		IconReflectHorizontal,
		IconTune,
		IconVideo,
		IconVideoOffOutline,
	},

	props: {
		recordingConsentGiven: {
			type: Boolean,
			default: false,
		},

		isDialog: {
			type: Boolean,
			default: true,
		},
	},

	emits: ['update:recordingConsentGiven'],

	setup() {
		const phoneQuery = window.matchMedia('(max-width: 500px)')
		const isPhone = ref(phoneQuery.matches)
		const updatePhone = (event) => {
			isPhone.value = event.matches
		}
		onMounted(() => phoneQuery.addEventListener('change', updatePhone))
		onBeforeUnmount(() => phoneQuery.removeEventListener('change', updatePhone))
		const video = ref(null)
		const isInCall = useIsInCall()
		const guestNameStore = useGuestNameStore()
		const settingsStore = useSettingsStore()
		const dialogHeaderId = `media-settings-header-${useId()}`

		const {
			devices,
			updateDevices,
			updatePreferences,
			currentVolume,
			currentThreshold,
			audioPreviewAvailable,
			videoPreviewAvailable,
			audioInputId,
			audioOutputId,
			audioOutputDevices,
			videoInputId,
			audioOutputSupported,
			updateAudioStream,
			subscribeToDevices,
			unsubscribeFromDevices,
			audioStreamError,
			videoStreamError,
			cameraNotice,
			virtualBackground,
			registerVideoElement,
			audioStream,
		} = useDevices()

		const isVirtualBackgroundAvailable = computed(() => virtualBackground.value?.isAvailable())

		const devicesTab = {
			id: 'devices',
			label: t('spreed', 'Devices'),
			icon: markRaw(IconCogOutline),
		}
		const backgroundsTab = {
			id: 'backgrounds',
			label: t('spreed', 'Backgrounds'),
			icon: markRaw(() => h(NcIconSvgWrapper, { svg: IconBackground })),
		}
		const tabs = computed(() => isVirtualBackgroundAvailable.value ? [devicesTab, backgroundsTab] : [devicesTab])

		return {
			AVATAR,
			isInCall,
			guestNameStore,
			settingsStore,
			video,
			// useDevices
			devices,
			updateDevices,
			updatePreferences,
			currentVolume,
			currentThreshold,
			audioPreviewAvailable,
			videoPreviewAvailable,
			audioInputId,
			audioOutputId,
			audioOutputDevices,
			videoInputId,
			audioOutputSupported,
			updateAudioStream,
			subscribeToDevices,
			unsubscribeFromDevices,
			registerVideoElement,
			audioStreamError,
			videoStreamError,
			cameraNotice,
			virtualBackground,
			audioStream,
			tabs,
			dialogHeaderId,
			supportStartWithoutMedia,
			supportDefaultBlurVirtualBackground,
			actorStore: useActorStore(),
			token: useGetToken(),
			isMobile: useIsMobile(),
			isPhone,
			IconMicrophoneOffOutline,
		}
	},

	data() {
		return {
			show: false,
			k4NameEmpty: false, // ket4tec (NAS_CLOUD#161): имя гостя пусто при открытии — поле не пропадает с первой буквой
			tabContent: 'devices',
			audioOn: undefined,
			videoOn: undefined,
			notifyCall: true,
			updatedBackground: undefined,
			audioDeviceStateChanged: false,
			videoDeviceStateChanged: false,
			isPublicShareAuthSidebar: false,
			isMirrored: false,
			skipBlurVirtualBackground: false,
			mediaLoading: false,
			isDeviceCheck: false,
			pvIn: false, // ket4tec: видео превью проявлено (по первому кадру)
			k4CloseOnJoin: false, // ket4tec #172: закрыть шторку, когда звонок откроется
		}
	},

	computed: {
		displayName() {
			return this.actorStore.displayName
		},

		isGuest() {
			return !this.userId && this.actorStore.actorType === ATTENDEE.ACTOR_TYPE.GUESTS
		},

		isVoiceRoom() {
			return Boolean(this.conversation.attributes & CONVERSATION.ATTRIBUTE.VOICE_ROOM)
		},

		isClassified() {
			return isClassifiedConversation(this.conversation)
		},

		hideCloseButton() {
			// Guests don't have Home dashboard so no rooting possible
			return this.isGuest && this.isVoiceRoom && this.isBeforeJoinCall
		},

		userId() {
			return this.actorStore.userId
		},

		blurVirtualBackgroundEnabled() {
			return this.settingsStore.blurVirtualBackgroundEnabled
		},

		showVideo() {
			return this.videoPreviewAvailable && this.videoOn
		},

		audioButtonTitle() {
			if (!this.audioPreviewAvailable) {
				return t('spreed', 'No audio')
			}
			if (this.audioOn) {
				return disableKeyboardShortcuts
					? t('spreed', 'Mute audio')
					: t('spreed', 'Mute audio (M)')
			} else {
				return disableKeyboardShortcuts
					? t('spreed', 'Unmute audio')
					: t('spreed', 'Unmute audio (M)')
			}
		},

		videoButtonTitle() {
			if (!this.videoPreviewAvailable) {
				return t('spreed', 'No camera')
			}
			if (this.videoOn) {
				return disableKeyboardShortcuts
					? t('spreed', 'Disable video')
					: t('spreed', 'Disable video (V)')
			} else {
				return disableKeyboardShortcuts
					? t('spreed', 'Enable video')
					: t('spreed', 'Enable video (V)')
			}
		},

		mirrorToggleLabel() {
			return this.isMirrored
				? t('spreed', 'Display video as you will see it (mirrored)')
				: t('spreed', 'Display video as others will see it')
		},

		conversation() {
			return this.$store.getters.conversation(this.token) || this.$store.getters.dummyConversation
		},

		hasCall() {
			return this.conversation.hasCall
		},

		isCurrentlyRecording() {
			return [
				CALL.RECORDING.VIDEO_STARTING,
				CALL.RECORDING.AUDIO_STARTING,
				CALL.RECORDING.VIDEO,
				CALL.RECORDING.AUDIO,
			].includes(this.conversation.callRecording)
		},

		isInLobby() {
			return this.$store.getters.isInLobby
		},

		isJoiningCall() {
			return this.$store.getters.isJoiningCall(this.token)
		},

		recordingConsent() {
			return getTalkConfig(this.token, 'call', 'recording-consent')
		},

		isRecordingConsentRequired() {
			if (this.isClassified) {
				// Recordings are blocked in classified conversations, UI is hidden
				return false
			}
			return this.recordingConsent === CONFIG.RECORDING_CONSENT.REQUIRED
				|| (this.recordingConsent === CONFIG.RECORDING_CONSENT.OPTIONAL && this.conversation.recordingConsent === CALL.RECORDING_CONSENT.ENABLED)
		},

		phoneSetup() {
			return this.isDialog && this.isPhone && (this.isBeforeJoinCall || this.isInCall)
		},

		isBeforeJoinCall() {
			return !this.isInCall && !this.isInLobby && !this.isDeviceCheck
		},

		showRecordingWarning() {
			return this.isBeforeJoinCall && (this.isCurrentlyRecording || this.isRecordingConsentRequired)
		},

		showNotifyCallOption() {
			return !this.hasCall && !this.isPublicShareAuthSidebar
				&& this.isBeforeJoinCall && !this.isVoiceRoom
		},

		showUpdateChangesButton() {
			return (this.isDeviceCheck
				|| this.isInCall)
			&& (this.updatedBackground
				|| this.audioDeviceStateChanged
				|| this.videoDeviceStateChanged)
		},

		connectionFailed() {
			return this.$store.getters.connectionFailed(this.token)
		},

		startWithoutMediaEnabled() {
			return this.settingsStore.startWithoutMedia
		},

		audioStreamErrorMessage() {
			if (!this.audioStreamError) {
				return null
			}

			if (this.audioStreamError.name === 'NotSupportedError' && !window.RTCPeerConnection) {
				return t('spreed', 'Calls are not supported in your browser')
			}

			// In newer browser versions MediaDevicesManager is not supported in
			// insecure contexts; in older browser versions it is, but getting
			// the user media fails with "NotAllowedError".
			const isInsecureContext = 'isSecureContext' in window && !window.isSecureContext
			const isInsecureContextAccordingToErrorMessage = this.audioStreamError.message && this.audioStreamError.message.includes('Only secure origins')
			if ((this.audioStreamError.name === 'NotSupportedError' && isInsecureContext)
				|| (this.audioStreamError.name === 'NotAllowedError' && isInsecureContextAccordingToErrorMessage)) {
				return 'Микрофон недоступен: ссылка открыта не в защищённом виде. Откройте звонок по ссылке из приглашения' // ket4tec (NAS_CLOUD#162)
			}

			if (this.audioStreamError.name === 'NotAllowedError') {
				return t('spreed', 'Access to microphone was denied')
			}

			return t('spreed', 'Error while accessing microphone')
		},

		cameraNoticeText() {
			const n = this.cameraNotice
			if (!n) {
				return null
			}
			const hung = n.label ? `Камера «${n.label}» не отвечает` : 'Камера не отвечает'
			if (n.next) {
				return `${hung}, включаю «${n.next}»`
			}
			return n.reload ? `${hung}. Обновите страницу и выберите другую камеру` : `${hung}. Выберите другую камеру`
		},

		videoStreamErrorMessage() {
			if (!this.videoStreamError) {
				return null
			}

			if (this.videoStreamError.name === 'TimeoutError') {
				return 'Камера не отвечает. Выберите другую камеру'
			}

			if (this.videoStreamError.name === 'NotSupportedError' && !window.RTCPeerConnection) {
				return t('spreed', 'Calls are not supported in your browser')
			}

			// In newer browser versions MediaDevicesManager is not supported in
			// insecure contexts; in older browser versions it is, but getting
			// the user media fails with "NotAllowedError".
			const isInsecureContext = 'isSecureContext' in window && !window.isSecureContext
			const isInsecureContextAccordingToErrorMessage = this.videoStreamError.message && this.videoStreamError.message.includes('Only secure origins')
			if ((this.videoStreamError.name === 'NotSupportedError' && isInsecureContext)
				|| (this.videoStreamError.name === 'NotAllowedError' && isInsecureContextAccordingToErrorMessage)) {
				return 'Камера недоступна: ссылка открыта не в защищённом виде. Откройте звонок по ссылке из приглашения' // ket4tec (NAS_CLOUD#162)
			}

			if (this.videoStreamError.name === 'NotAllowedError') {
				return t('spreed', 'Access to camera was denied')
			}

			return t('spreed', 'Error while accessing camera')
		},

		disabledCallButton() {
			return (this.isRecordingConsentRequired && !this.recordingConsentGiven)
				|| (this.isGuest && !this.guestNameStore.guestUserName.length)
		},

		forceShowMediaSettings() {
			return !this.isInCall && this.isGuest && this.isDialog
		},
	},

	watch: {
		// ket4tec (NAS_CLOUD#172): sync — снимок кадра до того, как useDevices отцепит поток
		showVideo: {
			flush: 'sync',
			handler(v) {
				if (!v) {
					this.pvIn = false
					this.snapOut()
					return
				}
				// поток в превью живёт и при выключенной кнопке — «playing» второй раз не придёт, проявляем по уже идущему кадру
				requestAnimationFrame(() => {
					if (this.$refs.video?.readyState >= 2) {
						this.pvIn = this.showVideo
					}
				})
			},
		},

		show(newValue) {
			if (newValue) {
				this.k4NameEmpty = !this.guestNameStore.guestUserName.length
				this.subscribeToDevices(PARTICIPANT.PERMISSIONS.MAX_DEFAULT)
				this.$nextTick(() => {
					this.registerVideoElement(this.video)
				})

				if (this.settingsStore.startWithoutMedia) {
					// Disable audio
					this.audioOn = false
					BrowserStorage.setItem('audioDisabled_' + this.token, 'true')
					// Disable video
					this.videoOn = false
					BrowserStorage.setItem('videoDisabled_' + this.token, 'true')
				} else {
					this.audioOn = !BrowserStorage.getItem('audioDisabled_' + this.token)
					this.videoOn = !BrowserStorage.getItem('videoDisabled_' + this.token)
				}
				this.notifyCall = BrowserStorage.getItem('silentCall_' + this.token) !== 'true'

				// Set virtual background depending on BrowserStorage's settings
				if (BrowserStorage.getItem('virtualBackgroundEnabled') === 'true') {
					if (BrowserStorage.getItem('virtualBackgroundType') === VIRTUAL_BACKGROUND.BACKGROUND_TYPE.BLUR) {
						this.blurVirtualBackground()
					} else if (BrowserStorage.getItem('virtualBackgroundType') === VIRTUAL_BACKGROUND.BACKGROUND_TYPE.IMAGE) {
						this.setVirtualBackgroundImage(BrowserStorage.getItem('virtualBackgroundUrl'))
					}
				} else if (this.blurVirtualBackgroundEnabled && !this.skipBlurVirtualBackground) {
					// Fall back to global blur background setting
					this.blurVirtualBackground()
				} else {
					this.clearVirtualBackground()
				}
			}
			// Teardown should be handled in close() to cover both NcDialog and div use-cases
		},

		audioInputId(audioInputId) {
			if (!this.isInCall && this.tabContent === 'devices' && audioInputId && !this.audioOn
				&& !this.settingsStore.startWithoutMedia) {
				this.toggleAudio()
			}
		},

		videoInputId(videoInputId) {
			if (this.tabContent === 'devices' && videoInputId && !this.videoOn
				&& !this.settingsStore.startWithoutMedia) {
				this.toggleVideo()
			}
		},

		isInCall(value) {
			if (value && this.k4CloseOnJoin) {
				this.k4CloseOnJoin = false
				this.close()
			}
			if (value) {
				const virtualBackgroundEnabled = BrowserStorage.getItem('virtualBackgroundEnabled') === 'true'
				// Apply global blur background setting
				if (this.blurVirtualBackgroundEnabled && !this.skipBlurVirtualBackground && !virtualBackgroundEnabled) {
					this.blurBackground(true)
				}
			} else {
				if (this.isDialog && this.show) {
					this.close()
				}
				// Reset the flag for the next call
				this.skipBlurVirtualBackground = false
			}
		},

		isJoiningCall(value) {
			// вход не удался — шторку не держим
			if (!value && this.k4CloseOnJoin && !this.isInCall) {
				this.k4CloseOnJoin = false
				this.close()
			}
		},

		connectionFailed(value) {
			if (value) {
				this.skipBlurVirtualBackground = false
			}
		},

		hasCall(value) {
			if (value && this.forceShowMediaSettings) {
				this.showMediaSettings()
			}
		},
	},

	created() {
		useHotKey('m', this.handleAudioHotKey, { allowInModal: true })
		useHotKey('v', this.handleVideoHotKey, { allowInModal: true })
	},

	beforeMount() {
		subscribe('talk:media-settings:show', this.showMediaSettings)
		subscribe('talk:media-settings:hide', this.closeModalAndApplySettings)
	},

	mounted() {
		if (!this.isDialog) {
			this.showMediaSettings()
		} else {
			// ket4tec v7: на iOS с живым потоком крестик не получал click, а тап по подложке оставлял пустую страницу
			// (затухание NcModal поверх живого видео со стеклянными кнопками, поток гасился до того, как шторка ушла).
			// Тап по крестику или подложке ловим сами по координатам и убираем шторку сразу, поток гасим следом.
			document.addEventListener('touchstart', this.k7TouchStart, { capture: true, passive: true })
			document.addEventListener('touchend', this.k7TouchEnd, { capture: true, passive: false })
		}
	},

	beforeUnmount() {
		unsubscribe('talk:media-settings:show', this.showMediaSettings)
		unsubscribe('talk:media-settings:hide', this.closeModalAndApplySettings)

		if (!this.isDialog) {
			this.close()
		}
		document.removeEventListener('touchstart', this.k7TouchStart, { capture: true })
		document.removeEventListener('touchend', this.k7TouchEnd, { capture: true })
	},

	methods: {
		t,
		snapOut() {
			const v = this.$refs.video
			const c = this.$refs.pvSnap
			if (!v || !c || !v.videoWidth) {
				return
			}
			c.width = v.videoWidth
			c.height = v.videoHeight
			try {
				c.getContext('2d').drawImage(v, 0, 0)
			} catch (e) {
				return
			}
			c.style.transition = 'none'
			c.style.opacity = '1'
			c.getBoundingClientRect()
			c.style.transition = 'opacity 1s cubic-bezier(.4, 0, .6, 1)' // как плитка (k7call.scss .k4-vf)
			c.style.opacity = '0'
		},

		handleDialogClose() {
			if (this.isBeforeJoinCall && this.isVoiceRoom && !this.isGuest) {
				this.$router?.push({ name: 'root' })
			}
			this.close()
		},

		showMediaSettings(page) {
			this.show = true
			if (page === 'video-verification') {
				this.isPublicShareAuthSidebar = true
			}

			if (page === 'device-check') {
				this.isDeviceCheck = true
				this.tabContent = 'devices'
			} else if (page === 'backgrounds') {
				this.isDeviceCheck = true
				this.tabContent = 'backgrounds'
			}
		},

		k7TouchStart(e) {
			const p = e.touches[0]
			this.k7Touch = p ? { x: p.clientX, y: p.clientY } : null
		},

		k7TouchEnd(e) {
			const p = e.changedTouches[0]
			const s = this.k7Touch
			this.k7Touch = null
			if (!this.show || this.hideCloseButton || !p || !s || Math.hypot(p.clientX - s.x, p.clientY - s.y) > 12) {
				return
			}
			const box = [...document.querySelectorAll('.modal-mask')].find((m) => m.querySelector('.media-settings'))
			const cont = box?.querySelector('.modal-container')
			if (!cont || getComputedStyle(box).display === 'none') {
				return
			}
			const inside = (el) => {
				const r = el?.getBoundingClientRect()
				return !!r && p.clientX >= r.left && p.clientX <= r.right && p.clientY >= r.top && p.clientY <= r.bottom
			}
			const onX = inside(box.querySelector('.modal-container__close'))
			if (!onX && (inside(cont) || !inside(box))) {
				return
			}
			e.preventDefault() // без click-призрака по списку под шторкой
			this.handleDialogClose()
		},

		close() {
			this.k4CloseOnJoin = false
			clearTimeout(this.k4CloseTimer)
			// ket4tec v7: сначала убрать шторку, поток и фон гасить уже без неё (iOS: пустая страница после закрытия)
			const wasShown = this.show
			this.show = false
			if (wasShown) {
				this.$nextTick(() => {
					// Disable virtual background and release devices when closing
					this.clearVirtualBackground()
					this.unsubscribeFromDevices(PARTICIPANT.PERMISSIONS.MAX_DEFAULT)
				})
			}
			this.updatedBackground = undefined
			this.audioDeviceStateChanged = false
			this.videoDeviceStateChanged = false
			this.isPublicShareAuthSidebar = false
			this.isDeviceCheck = false
			this.isMirrored = false
			// Update devices preferences
			this.updatePreferences('audioinput')
			this.updatePreferences('audiooutput')
			this.updatePreferences('videoinput')
		},

		toggleAudio() {
			if (!this.audioOn) {
				BrowserStorage.removeItem('audioDisabled_' + this.token)
				this.audioOn = true
			} else {
				BrowserStorage.setItem('audioDisabled_' + this.token, 'true')
				this.audioOn = false
			}
			this.audioDeviceStateChanged = true
		},

		handleAudioHotKey() {
			if (this.show && this.audioPreviewAvailable && !this.audioStreamError) {
				this.toggleAudio()
			}
		},

		handleVideoHotKey() {
			if (this.show && this.videoPreviewAvailable && !this.videoStreamError) {
				this.toggleVideo()
			}
		},

		toggleVideo() {
			if (!this.videoOn) {
				BrowserStorage.removeItem('videoDisabled_' + this.token)
				this.videoOn = true
			} else {
				BrowserStorage.setItem('videoDisabled_' + this.token, 'true')
				this.videoOn = false
			}
			this.videoDeviceStateChanged = true
		},

		setNotifyCall(value) {
			if (!value) {
				BrowserStorage.setItem('silentCall_' + this.token, 'true')
			} else {
				BrowserStorage.removeItem('silentCall_' + this.token)
			}
		},

		closeModalAndApplySettings() {
			// ket4tec NAS_CLOUD#172: вход из проверки — шторка держится, пока звонок не откроется под ней
			// (иначе ~0,4 с мелькает гостевая страница с «Соединение…»). Фон, выбранный до входа, применяется сразу.
			if (this.updatedBackground) {
				this.handleUpdateBackground(this.updatedBackground)
			}

			if (this.show && this.isBeforeJoinCall) {
				this.k4CloseOnJoin = true
				clearTimeout(this.k4CloseTimer)
				this.k4CloseTimer = setTimeout(() => this.k4CloseOnJoin && this.close(), 20000) // ponytail: страховка, если вход повис
				return
			}

			if (this.audioDeviceStateChanged && this.isInCall) {
				if (this.audioOn) {
					localMediaModel.enableAudio()
				} else {
					localMediaModel.disableAudio()
				}
			}

			if (this.videoDeviceStateChanged && this.isInCall) {
				if (this.videoOn) {
					localMediaModel.enableVideo()
				} else {
					localMediaModel.disableVideo()
				}
			}

			this.close()
		},

		handleUpdateBackground(background) {
			// Default global blur background setting was changed by user
			if (this.blurVirtualBackgroundEnabled && background !== VIRTUAL_BACKGROUND.BACKGROUND_TYPE.BLUR) {
				this.skipBlurVirtualBackground = true
			}
			// Apply the new background
			if (background === VIRTUAL_BACKGROUND.BACKGROUND_TYPE.NONE) {
				this.clearBackground()
			} else if (background === VIRTUAL_BACKGROUND.BACKGROUND_TYPE.BLUR) {
				this.blurBackground(this.blurVirtualBackgroundEnabled)
			} else {
				this.setBackgroundImage(background)
			}
		},

		handleUpdateVirtualBackground(background) {
			this.updatedBackground = background
			if (background === VIRTUAL_BACKGROUND.BACKGROUND_TYPE.NONE) {
				this.clearVirtualBackground()
			} else if (background === VIRTUAL_BACKGROUND.BACKGROUND_TYPE.BLUR) {
				this.blurVirtualBackground()
			} else {
				this.setVirtualBackgroundImage(background)
			}
		},

		/**
		 * Clears the virtualBackground: the background used in the MediaSettings preview
		 */
		clearVirtualBackground() {
			this.virtualBackground.setEnabled(false)
		},

		/**
		 * Clears the background of the participants in current or future call
		 */
		clearBackground() {
			if (this.isInCall) {
				localMediaModel.disableVirtualBackground()
			} else {
				BrowserStorage.removeItem('virtualBackgroundEnabled')
			}
		},

		/**
		 * Blurs the virtualBackground: the background used in the MediaSettings preview
		 */
		blurVirtualBackground() {
			this.virtualBackground.setEnabled(true)
			this.virtualBackground.setVirtualBackground({
				backgroundType: VIRTUAL_BACKGROUND.BACKGROUND_TYPE.BLUR,
				blurValue: VIRTUAL_BACKGROUND.BLUR_STRENGTH.DEFAULT,
			})
		},

		/**
		 * Blurs the background of the participants in current or future call
		 *
		 * @param {boolean} globalBlurVirtualBackground - Whether the global blur background setting is enabled (in Talk settings)
		 */
		blurBackground(globalBlurVirtualBackground = false) {
			if (this.isInCall) {
				localMediaModel.enableVirtualBackground()
				localMediaModel.setVirtualBackgroundBlur(VIRTUAL_BACKGROUND.BLUR_STRENGTH.DEFAULT, globalBlurVirtualBackground)
			} else if (!globalBlurVirtualBackground) {
				this.skipBlurVirtualBackground = true
				BrowserStorage.setItem('virtualBackgroundEnabled', 'true')
				BrowserStorage.setItem('virtualBackgroundType', VIRTUAL_BACKGROUND.BACKGROUND_TYPE.BLUR)
				BrowserStorage.setItem('virtualBackgroundBlurStrength', VIRTUAL_BACKGROUND.BLUR_STRENGTH.DEFAULT)
			}
		},

		/**
		 * Sets an image as background in virtualBackground: the background used in the MediaSettings preview
		 *
		 * @param {string} background the image's url
		 */
		setVirtualBackgroundImage(background) {
			this.virtualBackground.setEnabled(true)
			this.virtualBackground.setVirtualBackground({
				backgroundType: VIRTUAL_BACKGROUND.BACKGROUND_TYPE.IMAGE,
				virtualSource: background,
			})
		},

		/**
		 * Sets an image as background of the participants in current or future call
		 *
		 * @param {string} background the image's url
		 */
		setBackgroundImage(background) {
			if (this.isInCall) {
				localMediaModel.enableVirtualBackground()
				localMediaModel.setVirtualBackgroundImage(background)
			} else {
				BrowserStorage.setItem('virtualBackgroundEnabled', 'true')
				BrowserStorage.setItem('virtualBackgroundType', VIRTUAL_BACKGROUND.BACKGROUND_TYPE.IMAGE)
				BrowserStorage.setItem('virtualBackgroundUrl', background)
			}
		},

		setRecordingConsentGiven(value) {
			this.$emit('update:recordingConsentGiven', value)
		},

		handleAudioInputIdChange(audioInputId) {
			if (this.phoneSetup && audioInputId === null) {
				// Keep the device available for the adjacent unmute button.
				if (this.audioOn) {
					this.toggleAudio()
				}
				return
			}
			this.audioInputId = audioInputId
			if (this.phoneSetup && !this.isInCall && !this.audioOn) {
				this.toggleAudio()
			}
			this.audioDeviceStateChanged = true
			this.updatePreferences('audioinput')
		},

		handleAudioOutputIdChange(audioOutputId) {
			this.audioOutputId = audioOutputId
			this.updatePreferences('audiooutput')
		},

		handleVideoInputIdChange(videoInputId) {
			if (this.phoneSetup && videoInputId === null) {
				// Keep the device available for the adjacent unmute button.
				if (this.videoOn) {
					this.toggleVideo()
				}
				return
			}
			this.videoInputId = videoInputId
			if (this.phoneSetup && !this.videoOn) {
				this.toggleVideo()
			}
			this.videoDeviceStateChanged = true
			this.updatePreferences('videoinput')
		},

		async openAdvancedSettings() {
			await spawnDialog(AdvancedAudioDialog, {
				container: '.media-settings__settings',
			})
		},

		async setBlurVirtualBackgroundEnabled(value) {
			try {
				await this.settingsStore.setBlurVirtualBackgroundEnabled(value)
				if (value) {
					this.blurVirtualBackground()
				} else {
					this.virtualBackground.setEnabled(false)
				}
			} catch (error) {
				console.error('Failed to set blur background enabled:', error)
			}
		},
	},
}
</script>

<style lang="scss" scoped>
.media-settings {
	padding: calc(var(--default-grid-baseline) * 5);

	&__preview {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--border-radius-element, var(--border-radius-large));
		background-color: var(--color-loading-dark);
		aspect-ratio: 1/1; // ket4tec (NAS_CLOUD#172): превью — квадрат, как плитка в звонке
		margin-inline-end: var(--default-grid-baseline);
		isolation: isolate; // ket4tec: облако (z-index -1) под видео, но над фоном превью
	}

	&__preview > &__preview-mirror {
		position: absolute;
		top: calc(var(--default-grid-baseline) * 2);
		inset-inline-end: calc(var(--default-grid-baseline) * 2);
	}

	&__toggles {
		display: flex;
		gap: calc(0.5 * var(--default-grid-baseline));
		padding: calc(0.5 * var(--default-grid-baseline));
		position: absolute;
		bottom: calc(var(--default-grid-baseline) * -2);
		inset-inline-start: 50%;
		transform: translateX(-50%);
		background: var(--color-main-background);
		border-radius: var(--border-radius-element, calc(var(--default-clickable-area) / 2));
		box-shadow: 0 0 var(--default-grid-baseline) var(--color-box-shadow);
		z-index: 2;
	}

	&__content {
		display: grid;
		grid-template-columns: 4fr 3fr;
		gap: calc(var(--default-grid-baseline) * 2);

		&--mobile {
			grid-template-columns: 1fr;
			gap: calc(var(--default-grid-baseline) * 4);
		}
	}

	// ket4tec: окно «Проверить устройства» сразу в финальном размере — без этого оно растёт,
	// когда браузер выдал доступ к камере и подписи устройств удлинились
	.modal-container &__content:not(&__content--mobile) {
		grid-template-columns: minmax(0, 4fr) minmax(0, 3fr);
		width: min(818px, calc(100vw - 120px));
	}

	&__settings {
		max-width: 450px; // 1/2 large modal width
		display: flex;
		flex-direction: column;
	}

	&__fields {
		display: contents;
	}

	&__guest {
		margin-top: var(--default-grid-baseline);
	}

	&__device-error {
		padding: calc(var(--default-grid-baseline) * 2);
	}
}

.preview {
	&__video {
		max-width: 100%;
		object-fit: contain;
		max-height: 100%;
		border-radius: var(--border-radius-element);
		position: absolute;
		top: 0;
		inset-inline-start: 0;

		&--mirrored {
			transform: none !important;
		}
	}

	// ket4tec: видео проявляется по первому кадру, копия кадра гаснет (snapOut); облако под ними (z-index -1 в изолированном превью)
	&__video {
		opacity: 0;
		transition: opacity 1s cubic-bezier(.4, 0, .6, 1); // как плитка в звонке (.k4-vf)
		&--in { opacity: 1; }
	}
	&__snap {
		pointer-events: none;
		transition: none;
	}

	&__novideo {
		position: absolute;
		inset: 0;
		z-index: -1;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		width: 100%;
		height: 100%;
		border-radius: var(--border-radius-element);
	}

	// ket4tec: «Камера не отвечает, включаю …» поверх превью
	&__notice {
		position: absolute;
		top: calc(var(--default-grid-baseline) * 3);
		inset-inline: calc(var(--default-grid-baseline) * 3);
		z-index: 2;
		margin: 0;
		padding: calc(var(--default-grid-baseline) * 2) calc(var(--default-grid-baseline) * 3);
		border-radius: var(--border-radius-element);
		background: rgba(0, 0, 0, 0.72);
		color: #fff;
		font-size: 15px;
		line-height: 1.35;
		text-align: center;
	}
}

.action-button {
	margin-inline: auto;
	margin-top: var(--default-grid-baseline);
}

.checkbox {
	margin-block: var(--default-grid-baseline);
	&--warning {
		&:focus-within :deep(.checkbox-radio-switch__label),
		& :deep(.checkbox-radio-switch__label:hover) {
			background-color: var(--note-background) !important;
		}
	}
}

.media-settings__recording-warning--mobile {
	max-width: 450px;
}

.background-preview {
	overflow: hidden;

	&::before {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(rgba(0, 0, 0, 0.2), rgba(0, 0, 0, 0.2)), center / cover no-repeat var(--image-background);
		filter: blur(10px);
		transform: scale(1.1);
	}
}

// Override NcModal styles for large horizontal layout
:deep(.modal-wrapper--large > .modal-container) {
	width: unset !important;
}

</style>

<style lang="scss">
// ket4tec 9Б (приёмка 10.11). Вес :root:root:root — поверх k7call.scss, сам k7call.scss не трогаем (там же работает 9А).
// п.1: микрофон и камера — в нижний угол превью, не на лицо
:root:root:root body .media-settings__toggles { inset: auto; inset-block-end: 12px; inset-inline-start: 12px; transform: none; gap: 8px; }

:root:root:root body .media-settings__toggles .button-vue { width: 44px; min-width: 44px; height: 44px; }
// п.2: длинное имя камеры — многоточие с отступом от стрелки
:root:root:root body .media-settings :is(.media-devices-selector, .face-frame) .vs__selected-options { padding-inline-end: 12px !important; }
// п.26
.media-settings .k4-join-hint { margin: 10px 0 0; text-align: center; font-size: 14px; color: var(--k7-fg2, var(--color-text-maxcontrast)); }
@media (max-width: 500px) {
	:root:root:root body .media-settings__toggles { inset-block-end: 10px; inset-inline-start: 10px; }
	:root:root:root body .media-settings__toggles .button-vue { width: 40px; min-width: 40px; height: 40px; }
}
@media (max-width: 500px) {
	// Only the guest entry covers a placeholder. Keep the backdrop during a call.
	body#body-public:has(.k7-mobile-entry) {
		.modal-mask:has(.k7-mobile-entry) { background: transparent !important; backdrop-filter: none !important; }
		.guest-join { visibility: hidden; }

		// Keep the existing theme logo clear of the card and the keyboard.
		#header .logo {
			position: fixed;
			margin: 0 !important;
			inset-inline-start: clamp(9px, 4vw, 16px) !important;
			top: max(6px, calc(var(--k7-vv-height, 100dvh) / 2 - 273px)) !important;
		}
		&:has(.username-form input:focus) #header .logo { visibility: hidden; }
		@media (max-height: 550px) {
			#header .logo { visibility: hidden; }
		}
	}
	:root:root:root body .modal-wrapper:has(.k7-phone-setup) {
		position: fixed !important;
		top: var(--k7-vv-top, 0px) !important;
		height: var(--k7-vv-height, 100dvh) !important;
		padding: 12px clamp(9px, 4vw, 16px) max(12px, var(--k7-ios-pill, 0px)) !important;
		box-sizing: border-box;
		justify-content: center !important;

		.modal-container {
			height: auto !important;
			max-height: 100% !important;
			border-radius: 26px !important;
			box-shadow: 0 12px 40px #412b4511 !important;

			.modal-container__close {
				width: 40px !important;
				min-width: 40px !important;
				height: 40px !important;
				border-radius: 50% !important;
				background: var(--k7-bg3) !important;
				color: var(--k7-fg2) !important;
			}
		}
		// In the call the name field is absent. Reserve its space below the sheet.
		&:has(.k7-mobile-devices) { padding-bottom: calc(max(12px, var(--k7-ios-pill, 0px)) + 63px) !important; }
	}
	:root:root:root body .k7-phone-setup {
		--setup-gap: 12px;
		--setup-icon: 44px;
		--setup-picture: 46%;
		padding: 16px !important;
		.media-settings__title { text-overflow: ellipsis; white-space: nowrap; overflow: hidden; }
		.media-settings__content--mobile {
			container-type: inline-size;
			display: grid !important;
			grid-template-columns: var(--setup-picture) minmax(0, 1fr);
			grid-template-rows: minmax(151px, auto) auto;
			align-items: center;
			gap: var(--setup-gap) !important;
			flex: none;
		}
		.media-settings__preview {
			width: 100% !important;
			margin: 0 !important;
			min-height: 0;
			overflow: visible;
			border-radius: 18px !important;
			.preview__video, .preview__novideo { border-radius: inherit; overflow: hidden; }
		}
		.media-settings__preview-mirror.button-vue {
			top: auto;
			bottom: 4px;
			inset-inline-end: 4px;
			width: 36px;
			height: 36px;
			min-width: 36px;
			min-height: 36px;
			background: #211b24aa !important;
			color: #fff !important;
		}
		.media-settings__toggles {
			inset-inline-start: calc(100% + var(--setup-gap));
			top: 50%;
			inset-block-end: auto;
			transform: translateY(-50%);
			width: calc(100cqw - 100% - var(--setup-gap));
			display: grid;
			grid-template-columns: var(--setup-icon) minmax(0, 1fr);
			grid-auto-rows: 47px;
			align-items: center;
			gap: 5px 7px;
			.button-vue {
				width: var(--setup-icon) !important;
				min-width: var(--setup-icon) !important;
				height: var(--setup-icon) !important;
				min-height: var(--setup-icon) !important;
				border: 0 !important;
				border-radius: 50% !important;
				margin: 0 !important;
				padding: 0 !important;
			}
			.button-vue { box-shadow: none !important; background: var(--k7-bg3) !important; }
			.button-vue:is([aria-label^="Включить"], [aria-label*="недоступно"]) { color: var(--k7-dng) !important; background: color-mix(in srgb, var(--k7-dng) 10%, var(--k7-bg2)) !important; }
			.media-devices-speaker-test-button { position: static !important; inset: auto !important; transform: none !important; }
			.media-devices-speaker-test-button .button-vue__text { display: none; }
		}
		.media-settings__settings { grid-column: 1 / -1; width: 100%; }
		.media-settings__fields { overflow: visible !important; }
		.face-frame {
			margin: 0;
			background: var(--k7-bg3);
			border: none;
			border-radius: 18px;
			padding: 5px 14px 8px;
			&__switch { display: flex; align-items: center; justify-content: space-between; min-height: 43px; font-size: 15px; font-weight: 600; }
			&__switch input[type=checkbox] {
				min-height: 0 !important;
				box-sizing: border-box;
				appearance: none;
				display: block;
				width: 42px;
				height: 25px;
				margin: 0;
				padding: 2px;
				border-radius: 24px;
				border: none;
				background: var(--k7-line2);
				&:checked { background: var(--k7-acc); }
				&::before { content: ''; display: block; width: 21px; height: 21px; border-radius: 50%; background: white; box-shadow: 0 1px 4px #0002; }
				&:checked::before { transform: translateX(17px); }
			}
			&__range { min-height: 34px; padding: 0; gap: 12px; }
			&__range:has(:disabled), &__switch:has(:disabled) { opacity: .48; }
			&__end { text-transform: capitalize; }
		}
		.k4-join-hint, .login-info { display: none !important; }
		.username-form { margin-top: 14px; column-gap: 8px; }
		.username-form .input-field__main-wrapper, .username-form .input-field__input { border-radius: 26px !important; }
		.username-form .input-field__input, .username-form .username-form__dice { min-height: 49px !important; }
		.username-form__dice { width: 49px !important; min-width: 49px !important; padding: 0 !important; color: var(--k7-fg); background: var(--k7-bg3) !important; border-radius: 50% !important; }
		.username-form__dice .button-vue__text { position: absolute; clip-path: inset(50%); }
		.action-button { margin-top: 12px !important; }
		&:has(.username-form input:focus) {
			.media-settings__content--mobile { row-gap: 8px !important; }
			padding-block: 9px !important;
			.face-frame { display: none; }
			.username-form { margin-top: 0; }
		}
		@media (max-width: 375px) {
			--setup-gap: 8px;
			--setup-picture: 44%;
			padding-inline: 12px !important;
			.media-settings__toggles { column-gap: 4px; }
		}
	}
}
</style>
