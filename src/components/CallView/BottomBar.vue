<!--
- SPDX-FileCopyrightText: 2025 Nextcloud GmbH and Nextcloud contributors
- SPDX-License-Identifier: AGPL-3.0-or-later
-->

<script setup lang="ts">
import {
	showError,
} from '@nextcloud/dialogs'
import { emit } from '@nextcloud/event-bus'
import { t } from '@nextcloud/l10n'
import { useMediaQuery, useResizeObserver } from '@vueuse/core'
import debounce from 'debounce'
import { computed, onMounted, onUnmounted, ref, toValue, useTemplateRef, watch } from 'vue'
import { useStore } from 'vuex'
import NcActionButton from '@nextcloud/vue/components/NcActionButton'
import NcActions from '@nextcloud/vue/components/NcActions'
import NcActionSeparator from '@nextcloud/vue/components/NcActionSeparator'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcLoadingIcon from '@nextcloud/vue/components/NcLoadingIcon'
import NcPopover from '@nextcloud/vue/components/NcPopover' // ket4tec (NAS_CLOUD#43): автокадрирование в звонке
import IconChevronUp from 'vue-material-design-icons/ChevronUp.vue'
import IconCogOutline from 'vue-material-design-icons/CogOutline.vue' // ket4tec v7: настройки звонка
import IconFaceRecognition from 'vue-material-design-icons/FaceRecognition.vue' // ket4tec (NAS_CLOUD#43)
import IconFullscreen from 'vue-material-design-icons/Fullscreen.vue'
import IconFullscreenExit from 'vue-material-design-icons/FullscreenExit.vue'
import IconPencil from 'vue-material-design-icons/Pencil.vue' // ket4tec: k4draw
import IconSubtitles from 'vue-material-design-icons/Subtitles.vue'
import IconSubtitlesOutline from 'vue-material-design-icons/SubtitlesOutline.vue'
import IconViewGalleryOutline from 'vue-material-design-icons/ViewGalleryOutline.vue'
import IconViewGridOutline from 'vue-material-design-icons/ViewGridOutline.vue'
import FaceFrameSelector from '../MediaSettings/FaceFrameSelector.vue' // ket4tec (NAS_CLOUD#43)
import ReactionMenu from '../TopBar/ReactionMenu.vue'
import TopBarMediaControls from '../TopBar/TopBarMediaControls.vue'
import CallEndLeaveButton from './CallEndLeaveButton.vue'
import DrawDock from './k4draw/DrawDock.vue' // ket4tec: k4draw
import MacMissing from './k4draw/MacMissing.vue' // ket4tec: k4draw
import {
	toggleFullscreen,
	useDocumentFullscreen,
} from '../../composables/useDocumentFullscreen.ts'
import { useGetToken } from '../../composables/useGetToken.ts'
import { useIsInCall } from '../../composables/useIsInCall.js'
import { ATTENDEE, CONVERSATION } from '../../constants.ts'
import {
	getTalkConfig,
	showTalkFeatureHint,
} from '../../services/CapabilitiesManager.ts'
import { useActorStore } from '../../stores/actor.ts'
import { useCallViewStore } from '../../stores/callView.ts'
import { useLiveTranscriptionStore } from '../../stores/liveTranscription.ts'
import { useSettingsStore } from '../../stores/settings.ts'
import { useSidebarStore } from '../../stores/sidebar.ts' // ket4tec: k4stk
import { isIOS, isSafari } from '../../utils/browserCheck.ts' // ket4tec (NAS_CLOUD#43)
import { isClassifiedConversation } from '../../utils/conversation.ts'
import { localCallParticipantModel, localMediaModel } from '../../utils/webrtc/index.js'
import { appPost, inApp, openMacReady } from './k4draw/macBridge.js' // ket4tec: k4draw, звонок в приложении (NAS_CLOUD#177)
import { boardBtn, canDraw, state as k4draw, toggleBoard } from './k4draw/useDrawing.js' // ket4tec: k4draw
import { state as k4stk, canUse as k4stkCan } from './k4stk/useStickers.js' // ket4tec: k4stk

const { isSidebar = false } = defineProps<{
	isSidebar: boolean
}>()

const store = useStore()
const token = useGetToken()
const actorStore = useActorStore()
// ket4tec (NAS_CLOUD#43): «телефон» — тот же порог 768, что в k7call.scss; на телефоне автокадрирование только в шторке настроек
const isPhone = useMediaQuery('(max-width: 768px)')
const isFullscreen = !isSidebar && useDocumentFullscreen()
const callViewStore = useCallViewStore()
const liveTranscriptionStore = useLiveTranscriptionStore()
const settingsStore = useSettingsStore()

const isLiveTranscriptionLoading = ref(false)
const bottomBar = useTemplateRef('bottomBar')
const callButtonWithActions = useTemplateRef('callButtonWithActions')

const conversation = computed(() => {
	return store.getters.conversation(token.value) || store.getters.dummyConversation
})
// ket4tec (NAS_CLOUD#43): автокадрирование в звонке; без видеодорожки кнопка неактивна. Настройка общая с «Проверкой устройств»
const k4FaceHasVideo = computed(() => !!localMediaModel.attributes.videoAvailable)
const k4FaceTitle = computed(() => k4FaceHasVideo.value ? 'Автокадрирование' : 'Камера выключена')
const k4FaceAppleHint = isIOS || isSafari

// ket4tec: k4draw. Одна кнопка «Рисовать» на всех устройствах (решение владельца 10.11, NAS_CLOUD#103 п.48–50):
// идёт показ экрана — рисуем поверх показа, иначе открывается доска; всё с одного касания
const k4Share = computed(() => !!k4draw.big && !!k4draw.keys[k4draw.big] && canDraw())
const k4BoardShown = computed(() => !!k4draw.board) // доска общая: открыта — значит на экране у всех (правило 11.11)
const k4Draw = computed(() => !isSidebar && (k4draw.gd, k4Share.value || boardBtn()))
/** «Рисовать»: включает рисование (и доску, если показа нет); повторное касание выключает рисование, доска остаётся. */
function k4DrawTap() {
	if (k4draw.mode) {
		k4draw.mode = false
	} else if (k4BoardShown.value) {
		k4draw.mode = canDraw()
	} else if (k4Share.value) {
		k4draw.mode = true
	} else {
		toggleBoard() // открывает свою доску и сразу включает рисование
	}
}
// ket4tec: на тач-устройствах «во весь экран» нет (Safari на iPhone не умеет): набор кнопок iPhone и iPad один
const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(hover: none) and (pointer: coarse)').matches
// ket4tec: k4stk. Кнопка «Гифки и стикеры»: только с HPB и по правилу рисования (гости — как в k4draw)
const k4stkBtn = computed(() => !isSidebar && (k4draw.gd, k4stkCan()))
const compactCall = useMediaQuery('(max-width: 500px)')
const phoneExpressions = computed(() => k4stkBtn.value && compactCall.value)
const sheetHeight = ref(0)
watch([sheetHeight, bottomBar], ([height, bar], _, onCleanup) => {
	const container = bar?.closest<HTMLElement>('#call-container')
	if (container && height) {
		container.style.setProperty('--k7-sheet-height', height + 'px')
		onCleanup(() => container.style.removeProperty('--k7-sheet-height'))
	}
})
const sidebarStore = useSidebarStore()
/** ket4tec (владелец 11.11): кнопка открывает вкладку «Гифки» боковой панели; открыта — закрывает */
function k4stkToggle() {
	if (k4stk.open) {
		sidebarStore.hideSidebar()
		return
	}
	emit('spreed:select-active-sidebar-tab', 'k4-stickers')
	sidebarStore.showSidebar()
}
const isGuestActor = computed(() => actorStore.actorType === ATTENDEE.ACTOR_TYPE.GUESTS)
const isVoiceRoom = computed(() => Boolean(conversation.value.attributes & CONVERSATION.ATTRIBUTE.VOICE_ROOM))

// Live transcription and translation are rejected by the backend in classified conversations
const isClassified = computed(() => isClassifiedConversation(conversation.value))
const isLiveTranscriptionSupported = computed(() => (getTalkConfig(token.value, 'call', 'live-transcription') || false) && !isClassified.value)
const hintTranscriptionSupported = computed(() => !isLiveTranscriptionSupported.value && showTalkFeatureHint(34) && !isClassified.value)
const isLiveTranslationSupported = computed(() => (getTalkConfig(token.value, 'call', 'live-translation') || false) && !isClassified.value)
const hintTranslationSupported = computed(() => !isLiveTranslationSupported.value && showTalkFeatureHint(34) && !isClassified.value)

const liveTranscriptionButtonLabel = computed(() => {
	if (callViewStore.isLiveTranscriptionEnabled && languageType.value === LanguageType.Original) {
		return t('spreed', 'Disable live transcription')
	}

	return t('spreed', 'Enable live transcription (generated by AI)')
})

const hintTranscriptionButtonLabel = computed(() => {
	return t('spreed', 'Enable live transcription (Live transcriptions app is not installed)')
})

const liveTranslationButtonLabel = computed(() => {
	if (callViewStore.isLiveTranscriptionEnabled && languageType.value === LanguageType.Target) {
		return t('spreed', 'Disable live translation')
	}

	return t('spreed', 'Enable live translation (generated by AI)')
})

const hintOriginalButtonLabel = computed(() => {
	return t('spreed', 'Original language')
})

const hintTranslationButtonLabel = computed(() => {
	return t('spreed', 'Live translations app is not installed')
})

const originalLanguageButtonLabel = computed(() => {
	const languageId = conversation.value.liveTranscriptionLanguageId || 'en'

	const languageName = liveTranscriptionStore.getLiveTranscriptionLanguages()?.[languageId]?.name ?? languageId

	return t('spreed', 'Original language: {languageName}', {
		languageName,
	})
})

const targetLanguageButtonLabel = computed(() => {
	const languageId = targetLanguageId.value
	if (!languageId) {
		return t('spreed', 'Translated language')
	}

	const languageName = liveTranscriptionStore.getLiveTranscriptionTargetLanguages()?.[languageId]?.name ?? languageId

	return t('spreed', 'Translated language: {languageName}', {
		languageName,
	})
})

const targetLanguageId = computed(() => {
	const languageId = settingsStore.liveTranscriptionTargetLanguageId

	if (languageId) {
		return languageId
	}

	return liveTranscriptionStore.getLiveTranscriptionDefaultTargetLanguageId()
})

const targetLanguageAvailable = computed(() => {
	const liveTranscriptionTargetLanguages = liveTranscriptionStore.getLiveTranscriptionTargetLanguages()

	const liveTranscriptionLanguageId = conversation.value.liveTranscriptionLanguageId || 'en'

	return targetLanguageId.value
		&& targetLanguageId.value !== liveTranscriptionLanguageId
		&& liveTranscriptionTargetLanguages && liveTranscriptionTargetLanguages[targetLanguageId.value]
})

const LanguageType = {
	Original: 'original',
	Target: 'target',
} as const

const languageType = ref<typeof LanguageType[keyof typeof LanguageType]>(LanguageType.Original)

const fullscreenLabel = computed(() => {
	return toValue(isFullscreen)
		? t('spreed', 'Exit full screen (F)')
		: t('spreed', 'Full screen (F)')
})

const showCallLayoutSwitch = computed(() => !isSidebar && !callViewStore.isEmptyCallView)
const isGrid = computed(() => callViewStore.isGrid)

const CALL_LAYOUT = {
	GRID: 'grid',
	SPEAKER: 'speaker',
} as const
const CALL_LAYOUT_COMPONENT = {
	[CALL_LAYOUT.GRID]: {
		label: 'Классика', // ket4tec: понятные подписи (п.47, NAS_CLOUD#153)
		icon: IconViewGridOutline,
	},
	[CALL_LAYOUT.SPEAKER]: {
		label: 'Говорящий крупно',
		icon: IconViewGalleryOutline,
	},
} as const
type CallLayout = typeof CALL_LAYOUT[keyof typeof CALL_LAYOUT]
const callLayouts = [CALL_LAYOUT.GRID, CALL_LAYOUT.SPEAKER] as const
const callLayout = computed(() => {
	if (isGrid.value) {
		return CALL_LAYOUT.GRID
	}
	return CALL_LAYOUT.SPEAKER
})

// ket4tec: меню «Вид» и фон в панели не сворачиваются — меню всегда в капсуле, фоны запрещены темой (настройки — шестерёнкой)
const COLLAPSIBLE_BUTTONS = ['liveTranscription', 'fullscreen'] as const
type CollapsibleButtons = Record<typeof COLLAPSIBLE_BUTTONS[number], boolean>
const isActionAvailableMask = computed<CollapsibleButtons>(() => ({
	fullscreen: !isSidebar && !isTouch,
	liveTranscription: !isSidebar && isLiveTranscriptionSupported.value,
}))
const hidingList = ref<CollapsibleButtons>({ ...isActionAvailableMask.value })
const hasHiddenItems = computed(() => Object.values(hidingList.value).some(Boolean))
const BUTTON_WITH_GAP_WIDTH = 38 // var(--default-clickable-area) + var--default-grid-baseline)
const MINIMAL_MEDIA_CONTROLS_WIDTH = 236 // Minimal width to show media controls properly
/**
 * Adjust the layout of the bottom bar based on the available width.
 *
 */
function adjustLayout() {
	if (!bottomBar.value) {
		return
	}
	// 20px is for side paddings of the bottom bar, 8px is for the gap between the call button and the options
	const availableWidth = bottomBar.value.clientWidth - callButtonWithActions.value!.clientWidth - 28
	if (availableWidth <= MINIMAL_MEDIA_CONTROLS_WIDTH) {
		// Not enough space to show anything, hide all buttons
		COLLAPSIBLE_BUTTONS.forEach((button) => {
			hidingList.value[button as keyof typeof hidingList.value] = true
		})
		return
	}

	const buttonsToRender = Math.floor((availableWidth - MINIMAL_MEDIA_CONTROLS_WIDTH) / BUTTON_WITH_GAP_WIDTH)
	// make the first n buttons visible, hide the rest
	const buttonsToCollapse = COLLAPSIBLE_BUTTONS.filter((button) => isActionAvailableMask.value[button])
	buttonsToCollapse.forEach((button, index) => {
		hidingList.value[button] = index >= buttonsToRender
	})
}

const debounceAdjustLayout = debounce(adjustLayout, 200)

useResizeObserver(bottomBar, () => {
	debounceAdjustLayout()
})

onMounted(() => {
	adjustLayout()
})

onUnmounted(() => {
	debounceAdjustLayout.clear?.()
})

/**
 * Load live transcription and translation languages.
 */
function handleLiveTranscriptionLanguageSelectorOpen() {
	liveTranscriptionStore.loadLiveTranscriptionLanguages()
	liveTranscriptionStore.loadLiveTranscriptionTranslationLanguages()
}

/**
 * Toggle live transcriptions.
 *
 * Live translations are enabled again if needed when live transcriptions are
 * toggled on.
 */
async function toggleLiveTranscriptionAndTranslation() {
	if (isLiveTranscriptionLoading.value) {
		return
	}

	isLiveTranscriptionLoading.value = true

	if (!callViewStore.isLiveTranscriptionEnabled) {
		await enableLiveTranscription()

		if (languageType.value === LanguageType.Target) {
			await enableLiveTranslation()
		}
	} else {
		await disableLiveTranscription()
	}

	isLiveTranscriptionLoading.value = false
}

/**
 * Toggle live transcriptions.
 */
async function toggleLiveTranscription() {
	if (isLiveTranscriptionLoading.value) {
		return
	}

	if (callViewStore.isLiveTranscriptionEnabled && languageType.value === LanguageType.Original) {
		isLiveTranscriptionLoading.value = true

		await disableLiveTranscription()

		isLiveTranscriptionLoading.value = false
	} else {
		await switchToOriginalLanguage()
	}
}

/**
 * Toggle live translations.
 *
 * Disabling live translations disables live transcriptions as well.
 */
async function toggleLiveTranslation() {
	if (isLiveTranscriptionLoading.value) {
		return
	}

	if (callViewStore.isLiveTranscriptionEnabled && languageType.value === LanguageType.Target) {
		isLiveTranscriptionLoading.value = true

		await disableLiveTranscription()

		isLiveTranscriptionLoading.value = false
	} else {
		await switchToTargetLanguage()
	}
}

/**
 * Enable live transcriptions, disabling live translations if they were already
 * enabled.
 */
async function switchToOriginalLanguage() {
	if (isLiveTranscriptionLoading.value) {
		return
	}

	isLiveTranscriptionLoading.value = true

	if (!callViewStore.isLiveTranscriptionEnabled && !(await enableLiveTranscription())) {
		isLiveTranscriptionLoading.value = false

		return
	}

	await disableLiveTranslation()

	isLiveTranscriptionLoading.value = false
}

/**
 * Enable live translations, enabling live transcriptions first if they were not
 * enabled yet.
 */
async function switchToTargetLanguage() {
	if (isLiveTranscriptionLoading.value) {
		return
	}

	isLiveTranscriptionLoading.value = true

	if (!callViewStore.isLiveTranscriptionEnabled && !(await enableLiveTranscription())) {
		isLiveTranscriptionLoading.value = false

		return
	}

	await enableLiveTranslation()

	isLiveTranscriptionLoading.value = false
}

/**
 * Enable live transcriptions.
 */
async function enableLiveTranscription() {
	// Strictly speaking it would be the responsibility of the components using
	// the language metadata to ensure that it is loaded before using it, but
	// for simplicity it is done here and enabling the live transcription is
	// tied to having said metadata.
	try {
		await liveTranscriptionStore.loadLiveTranscriptionLanguages()
	} catch (exception) {
		showError(t('spreed', 'Error when trying to load the available live transcription languages'))

		return false
	}

	try {
		await callViewStore.enableLiveTranscription(token.value)
	} catch (error) {
		showError(t('spreed', 'Failed to enable live transcription'))

		return false
	}

	return true
}

/**
 * Disable live transcriptions.
 */
async function disableLiveTranscription() {
	try {
		await callViewStore.disableLiveTranscription(token.value)
	} catch (error) {
		// Not being able to disable the live transcription is not really
		// relevant for the user, as the transcript will be no longer visible in
		// the UI anyway, so no error is shown in that case.
	}
}

/**
 * Enable live translations.
 *
 * Live transcriptions need to have been enabled first before enabling live
 * translations.
 */
async function enableLiveTranslation() {
	if (languageType.value === LanguageType.Target) {
		return
	}

	try {
		await callViewStore.setLiveTranscriptionTargetLanguage(token.value, targetLanguageId.value as string)
	} catch (error) {
		showError(t('spreed', 'Failed to enable live translations'))

		return
	}

	languageType.value = LanguageType.Target
}

/**
 * Disable live translations.
 *
 * This does not disable live transcriptions, so the transcription will continue
 * in the original language.
 */
async function disableLiveTranslation() {
	if (languageType.value === LanguageType.Original) {
		return
	}

	try {
		await callViewStore.setLiveTranscriptionTargetLanguage(token.value, null)
	} catch (error) {
		showError(t('spreed', 'Failed to disable live translations'))

		return
	}

	languageType.value = LanguageType.Original
}

// ket4tec: k4draw. Звонок в приложении K4Draw: вход и выход сообщаем приложению, «Мини» прячет окно звонка
const k4InCall = useIsInCall()
const k4Mini = computed(() => inApp && !isSidebar && k4InCall.value)
if (inApp && !isSidebar) {
	watch(k4InCall, (v, old) => (v || old) && appPost(v ? 'incall' : 'left'), { immediate: true })
	onUnmounted(() => appPost('left'))
}
/**
 * «Мини»: сначала мост (камеры и панель), и только когда он ответил — приложение прячет окно звонка.
 */
async function k4MiniTap() {
	if (await openMacReady()) {
		appPost('mini')
	} else {
		showError('Приложение не ответило, окно звонка оставлено. Попробуйте ещё раз.')
	}
}

// ket4tec: k4draw. Меню «Вид» — только сетка и докладчик: доска общая и локально не прячется (правило 11.11)
const viewValue = computed(() => callLayout.value)
const showViewMenu = computed(() => !isSidebar && showCallLayoutSwitch.value)
/**
 * Пункт меню «Вид».
 *
 * @param layout вид
 */
function pickView(layout: CallLayout) {
	setCallLayout(layout)
}

/**
 * Switches the call view to the given layout.
 *
 * @param layout the layout to switch to
 */
function setCallLayout(layout: CallLayout) {
	callViewStore.setCallViewMode({
		token: token.value,
		isGrid: layout === CALL_LAYOUT.GRID,
		// Picking the grid says nothing about how speaker view should look, so
		// the preference is kept for when it is picked again
		clearLast: false,
		manual: true,
	})
	callViewStore.setSelectedVideoPeerId(null)
}
</script>

<template>
	<div
		ref="bottomBar"
		class="bottom-bar"
		data-theme-dark>
		<!-- ket4tec: k4draw -->
		<DrawDock v-if="!isSidebar && k4draw.mode" />
		<MacMissing v-if="!isSidebar" />
		<div v-if="!isSidebar" class="bottom-bar-call-controls">
			<!-- ket4tec: k4draw. Только в приложении K4Draw (NAS_CLOUD#177) -->
			<NcButton
				v-if="k4Mini"
				variant="tertiary"
				title="Свернуть звонок в мини"
				aria-label="Мини"
				@click="k4MiniTap">
				Мини
			</NcButton>
			<!-- Fullscreen -->
			<NcButton
				v-if="isActionAvailableMask.fullscreen && !hidingList.fullscreen"
				:aria-label="fullscreenLabel"
				:variant="isFullscreen ? 'secondary' : 'tertiary'"
				:title="fullscreenLabel"
				@click="toggleFullscreen">
				<template #icon>
					<IconFullscreen v-if="!isFullscreen" :size="20" />
					<IconFullscreenExit v-else :size="20" />
				</template>
			</NcButton>
		</div>

		<div class="bottom-bar-call-controls">
			<!-- Local media controls -->
			<TopBarMediaControls
				:token="token"
				:model="localMediaModel"
				:isSidebar="isSidebar"
				:hideVirtualBackgroundShortcut="true"
				:localCallParticipantModel="localCallParticipantModel" />

			<!-- ket4tec: k4stk -->
			<NcButton
				v-if="k4stkBtn && !phoneExpressions"
				class="k4stk-btn"
				:class="{ 'k4stk-on': k4stk.mine }"
				:aria-pressed="k4stk.open"
				:title="k4stk.mine ? 'Гифки и стикеры: ваша сейчас на плитке' : 'Гифки и стикеры'"
				:aria-label="k4stk.mine ? 'Гифки и стикеры: ваша сейчас на плитке' : 'Гифки и стикеры'"
				:variant="k4stk.open ? 'secondary' : 'tertiary'"
				:style="{ '--p': k4stk.p }"
				@click="k4stkToggle">
				<template #icon>
					<span v-if="k4stk.mine && k4stk.mine.until" class="k4stk-ring" />
					<!-- ket4tec (NAS_CLOUD#109 п.3): миниатюры на кнопке нет — «моя на плитке» видно по цвету кнопки и кольцу таймера -->
					<svg
						viewBox="0 0 24 24"
						width="24"
						height="24"
						aria-hidden="true"><path
							fill="none"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linejoin="round"
							d="M20 12.5V7a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h5.5z" /><path
								fill="none"
								stroke="currentColor"
								stroke-width="1.8"
								stroke-linejoin="round"
								d="M20 12.5L12.5 20v-4.5a3 3 0 0 1 3-3z" /><circle
									cx="9"
									cy="10"
									r="1.2"
									fill="currentColor" /><circle
										cx="15"
										cy="10"
										r="1.2"
										fill="currentColor" /></svg>
				</template>
			</NcButton>
			<!-- ket4tec: k4draw. «Рисовать» — одна кнопка; Слива, пока рисую или открыта доска -->
			<NcButton
				v-if="k4Draw"
				class="k4-pencil"
				:class="{ 'k4-on': k4draw.mode || k4BoardShown }"
				:title="k4draw.mode ? 'Перестать рисовать' : 'Рисовать'"
				:aria-label="k4draw.mode ? 'Перестать рисовать' : 'Рисовать'"
				:aria-pressed="k4draw.mode"
				variant="tertiary"
				@click="k4DrawTap">
				<template #icon>
					<IconPencil :size="24" />
				</template>
			</NcButton>

			<!-- ket4tec (NAS_CLOUD#43): автокадрирование прямо в звонке, тот же переключатель и «Дальность», что в проверке устройств -->
			<NcPopover v-if="!isSidebar && !isPhone" popupRole="dialog">
				<template #trigger>
					<NcButton
						class="k7-call-settings k7-face-btn"
						variant="tertiary"
						:disabled="!k4FaceHasVideo"
						:title="k4FaceTitle"
						:aria-label="k4FaceTitle">
						<template #icon>
							<IconFaceRecognition :size="22" />
						</template>
					</NcButton>
				</template>
				<div class="k4-face-pop">
					<FaceFrameSelector />
					<p v-if="k4FaceAppleHint" class="k4-face-pop__hint">
						На iPhone и iPad можно включить системный «Центр внимания»: Пункт управления → Видеоэффекты → Центр внимания
					</p>
				</div>
			</NcPopover>

			<!-- ket4tec v7: настройки во время звонка — та же шторка устройств: микрофон, камера, динамик, кадр по лицу, фон.
				Стрелки-меню у микрофона и камеры не показываем (k7call.scss) -->
			<NcButton
				v-if="!isSidebar"
				class="k7-call-settings"
				variant="tertiary"
				:title="t('spreed', 'Settings')"
				:aria-label="t('spreed', 'Settings')"
				@click="emit('talk:media-settings:show')">
				<template #icon>
					<IconCogOutline :size="22" />
				</template>
			</NcButton>

			<!-- ket4tec: меню «Вид» — в капсуле на всех устройствах; доски в нём нет (правило 11.11: доска общая) -->
			<NcActions
				v-if="showViewMenu"
				class="k7-view"
				variant="tertiary"
				aria-label="Вид"
				title="Вид">
				<template #icon>
					<component :is="CALL_LAYOUT_COMPONENT[callLayout].icon" :size="22" />
				</template>
				<template v-if="showCallLayoutSwitch">
					<NcActionButton
						v-for="layout in callLayouts"
						:key="layout"
						class="k7-view-item"
						:modelValue="viewValue"
						:value="layout"
						type="radio"
						closeAfterClick
						@click="pickView(layout)">
						<template #icon>
							<component :is="CALL_LAYOUT_COMPONENT[layout].icon" :size="20" />
						</template>
						{{ CALL_LAYOUT_COMPONENT[layout].label }}
					</NcActionButton>
				</template>
			</NcActions>

			<!-- Reactions menu -->
			<ReactionMenu
				v-if="!isSidebar"
				:token="token"
				:localMediaModel="localMediaModel"
				:localCallParticipantModel="localCallParticipantModel"
				:phoneExpressions="phoneExpressions"
				@sheetResize="sheetHeight = $event" />

			<div
				v-if="!isSidebar && isLiveTranscriptionSupported && !hidingList.liveTranscription"
				class="live-transcription-button-wrapper">
				<NcButton
					:title="liveTranscriptionButtonLabel"
					:aria-label="liveTranscriptionButtonLabel"
					:variant="callViewStore.isLiveTranscriptionEnabled ? 'secondary' : 'tertiary'"
					:disabled="isLiveTranscriptionLoading"
					:class="{
						'translation-button': isLiveTranslationSupported || hintTranslationSupported,
					}"
					@click="toggleLiveTranscriptionAndTranslation">
					<template #icon>
						<NcLoadingIcon
							v-if="isLiveTranscriptionLoading"
							:size="20" />
						<IconSubtitles
							v-else-if="callViewStore.isLiveTranscriptionEnabled"
							:size="20" />
						<IconSubtitlesOutline
							v-else
							:size="20" />
					</template>
				</NcButton>

				<NcActions
					v-if="isLiveTranslationSupported"
					class="language-selector-button"
					@open="handleLiveTranscriptionLanguageSelectorOpen">
					<template #icon>
						<IconChevronUp :size="16" />
					</template>
					<NcActionButton
						class="language-selector__action"
						type="radio"
						:disabled="isLiveTranscriptionLoading"
						:modelValue="languageType"
						:value="LanguageType.Original"
						:title="originalLanguageButtonLabel"
						closeAfterClick
						@click="switchToOriginalLanguage">
						{{ originalLanguageButtonLabel }}
					</NcActionButton>
					<NcActionSeparator />
					<NcActionButton
						class="language-selector__action"
						type="radio"
						:disabled="isLiveTranscriptionLoading || !targetLanguageAvailable"
						:modelValue="languageType"
						:value="LanguageType.Target"
						:title="targetLanguageButtonLabel"
						closeAfterClick
						@click="switchToTargetLanguage">
						{{ targetLanguageButtonLabel }}
					</NcActionButton>
				</NcActions>
				<NcActions
					v-else-if="hintTranslationSupported"
					class="language-selector-button">
					<template #icon>
						<IconChevronUp :size="16" />
					</template>
					<NcActionButton
						class="language-selector__action"
						type="radio"
						:modelValue="languageType"
						:value="LanguageType.Original"
						:title="hintOriginalButtonLabel">
						{{ hintOriginalButtonLabel }}
					</NcActionButton>
					<NcActionSeparator />
					<NcActionButton
						class="language-selector__action"
						type="radio"
						disabled
						:modelValue="languageType"
						:value="LanguageType.Target"
						:title="hintTranslationButtonLabel">
						{{ hintTranslationButtonLabel }}
					</NcActionButton>
				</NcActions>
			</div>
			<div
				v-else-if="!isSidebar && hintTranscriptionSupported"
				class="live-transcription-button-wrapper">
				<NcButton
					:title="hintTranscriptionButtonLabel"
					:aria-label="hintTranscriptionButtonLabel"
					variant="secondary"
					disabled>
					<template #icon>
						<IconSubtitlesOutline
							:size="20" />
					</template>
				</NcButton>
			</div>
		</div>
		<div ref="callButtonWithActions" class="bottom-bar-options call-options">
			<!-- Collapsed actions -->
			<NcActions v-if="hasHiddenItems" forceMenu class="k7-more">
				<!-- Fullscreen -->
				<NcActionButton
					v-if="isActionAvailableMask.fullscreen && hidingList.fullscreen"
					:aria-label="fullscreenLabel"
					:variant="isFullscreen ? 'secondary' : 'tertiary'"
					:title="fullscreenLabel"
					@click="toggleFullscreen">
					<template #icon>
						<IconFullscreen v-if="!isFullscreen" :size="20" />
						<IconFullscreenExit v-else :size="20" />
					</template>
					{{ fullscreenLabel }}
				</NcActionButton>
				<NcActionButton
					v-if="isLiveTranscriptionSupported && hidingList.liveTranscription"
					:title="liveTranscriptionButtonLabel"
					:aria-label="liveTranscriptionButtonLabel"
					:variant="(callViewStore.isLiveTranscriptionEnabled && languageType === LanguageType.Target) ? 'secondary' : 'tertiary'"
					:disabled="isLiveTranscriptionLoading"
					@click="toggleLiveTranscription">
					<template #icon>
						<NcLoadingIcon
							v-if="isLiveTranscriptionLoading && languageType === LanguageType.Original"
							:size="20" />
						<IconSubtitles
							v-else-if="callViewStore.isLiveTranscriptionEnabled && languageType === LanguageType.Original"
							:size="20" />
						<IconSubtitlesOutline
							v-else
							:size="20" />
					</template>
					{{ liveTranscriptionButtonLabel }}
				</NcActionButton>
				<NcActionButton
					v-if="isLiveTranslationSupported && hidingList.liveTranscription"
					:title="liveTranslationButtonLabel"
					:aria-label="liveTranslationButtonLabel"
					:variant="(callViewStore.isLiveTranscriptionEnabled && languageType === LanguageType.Target) ? 'secondary' : 'tertiary'"
					:disabled="isLiveTranscriptionLoading || !targetLanguageAvailable"
					@click="toggleLiveTranslation">
					<template #icon>
						<NcLoadingIcon
							v-if="isLiveTranscriptionLoading && languageType === LanguageType.Target"
							:size="20" />
						<IconSubtitles
							v-else-if="callViewStore.isLiveTranscriptionEnabled && languageType === LanguageType.Target"
							:size="20" />
						<IconSubtitlesOutline
							v-else
							:size="20" />
					</template>
					{{ liveTranslationButtonLabel }}
				</NcActionButton>
			</NcActions>

			<CallEndLeaveButton
				v-show="!(isVoiceRoom && isGuestActor)"
				class="call-button"
				shrinkOnMobile
				:hideText="isSidebar"
				:tertiary="!!localMediaModel.attributes.localScreen" />
		</div>
	</div>
</template>

<style lang="scss" scoped>

// ket4tec (NAS_CLOUD#43): всплывашка автокадрирования (попап телепортируется, поэтому :global)
:global(.k4-face-pop) { width: 280px; max-width: 80vw; padding: 8px 12px; }
:global(.k4-face-pop__hint) { margin: 4px 0 0; color: var(--color-text-maxcontrast); font-size: var(--font-size-small, 13px); }

// ket4tec: k4stk. Кольцо таймера на кнопке
.bottom-bar :deep(.k4stk-btn.button-vue) { position: relative; }
.bottom-bar :deep(.k4stk-btn.button-vue .button-vue__icon) { position: static; }
.bottom-bar :deep(.k4stk-ring) {
	position: absolute;
	inset: 0;
	border-radius: 50%;
	background: conic-gradient(#fff calc(var(--p, 0) * 1turn), #ffffff2e 0);
	-webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2.5px));
	mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2.5px));
}

.bottom-bar {
	position: absolute;
	bottom: 0;
	inset-inline: 0;
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: var(--wrapper-padding);
	z-index: 10;
	overflow: hidden;

	:deep(.button-vue--tertiary) {
		background-color: var(--color-primary-light);
	}
}

.bottom-bar-call-controls {
	display: flex;
	align-items: center;
	flex-direction: row;
	gap: var(--default-grid-baseline);
}

.bottom-bar-call-controls:not(:has(*)) {
	display: none
}

.call-options {
	display: flex;
	align-items: center;
	flex-direction: row;
	gap: 4px;
}

.live-transcription-button-wrapper {
	display: flex;
	align-items: center;
	gap: 1px;

	// Overwriting NcButton styles
	.translation-button {
		border-start-end-radius: 2px;
		border-end-end-radius: 2px;
	}
}

.language-selector-button :deep(.action-item__menutoggle) {
	--button-size: var(--clickable-area-small);
	height: var(--default-clickable-area);
	border-start-start-radius: 2px;
	border-end-start-radius: 2px;
}

.language-selector__action {
	// Overwriting NcActionButton styles
	:deep(.action-button__longtext) {
		display: -webkit-box;
		-webkit-line-clamp: 1;
		-webkit-box-orient: vertical;
		overflow: hidden;
		text-overflow: ellipsis;
		padding: 0;
		max-width: 350px;
	}

	:deep(.action-button__longtext-wrapper) {
		max-width: 350px;
	}

	:deep(.action-button__icon) {
		width: 0;
		margin-inline-start: calc(var(--default-grid-baseline) * 3);
	}

	:deep(.action-button > span) {
		height: var(--default-clickable-area);
	}
}
</style>
