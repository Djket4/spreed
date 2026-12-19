<!--
 - SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 - SPDX-License-Identifier: AGPL-3.0-or-later
 -->

<script setup lang="ts">
import { getRequestToken } from '@nextcloud/auth'
import { loadState } from '@nextcloud/initial-state'
import { getLanguage, t } from '@nextcloud/l10n'
import { useMediaQuery } from '@vueuse/core'
import { computed, ref, watchEffect } from 'vue'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcGuestContent from '@nextcloud/vue/components/NcGuestContent'
import NcNoteCard from '@nextcloud/vue/components/NcNoteCard'
import NcPasswordField from '@nextcloud/vue/components/NcPasswordField'
import IconLockOutline from 'vue-material-design-icons/LockOutline.vue'

const publicShareAuth = loadState<{
	showBruteForceWarning?: boolean | null
	wrongpw?: boolean | null
}>('spreed', 'talk-public-share-auth', {})

const requestToken = getRequestToken()

const password = ref('')
const phone = useMediaQuery('(max-width: 500px)')
const compactCopy = computed(() => phone.value && getLanguage().startsWith('ru'))
// iOS can pan the visual viewport as well as shrink it when the keyboard opens.
watchEffect((cleanup) => {
	const viewport = window.visualViewport
	if (!phone.value || !viewport) {
		return
	}
	const style = document.body.style
	const align = () => {
		style.setProperty('--k7-auth-height', viewport.height + 'px')
		style.setProperty('--k7-auth-top', Math.max(0, viewport.offsetTop) + 'px')
	}
	align()
	viewport.addEventListener('resize', align)
	viewport.addEventListener('scroll', align)
	cleanup(() => {
		viewport.removeEventListener('resize', align)
		viewport.removeEventListener('scroll', align)
		style.removeProperty('--k7-auth-height')
		style.removeProperty('--k7-auth-top')
	})
})
</script>

<template>
	<NcGuestContent class="public-share__content">
		<template v-if="compactCopy">
			<h2>Вход в звонок</h2>
			<p>Введите пароль из приглашения.</p>
		</template>
		<h2 v-else>
			{{ t('spreed', 'This conversation is password-protected.') }}
		</h2>
		<NcNoteCard v-if="publicShareAuth.showBruteForceWarning" type="warning">
			{{ t('spreed', 'We have detected multiple invalid password attempts from your IP. Therefore your next attempt is throttled up to 30 seconds.') }}
		</NcNoteCard>
		<NcNoteCard v-if="publicShareAuth.wrongpw" type="error">
			{{ t('spreed', 'The password is wrong. Try again.') }}
		</NcNoteCard>
		<form
			class="public-share__form"
			method="POST">
			<IconLockOutline v-if="phone" class="auth-lock" aria-hidden="true" />
			<NcPasswordField
				v-model="password"
				:label="t('spreed', 'Password')"
				:autofocus="!phone"
				autocomplete="new-password"
				autocapitalize="off"
				spellcheck="false"
				name="password" />

			<input type="hidden" name="requesttoken" :value="requestToken">

			<NcButton type="submit" variant="primary" wide>
				{{ compactCopy ? 'Продолжить' : t('spreed', 'Submit') }}
			</NcButton>
		</form>
	</NcGuestContent>
</template>

<style scoped lang="scss">
.public-share__content {
	box-sizing: border-box;
	width: fit-content;
}

.public-share__form {
	display: flex;
	flex-direction: column;
	gap: calc(2 * var(--default-grid-baseline));
}
</style>

<style lang="scss">
@media (max-width: 500px) {
	body#body-login:has(#talk-guest-auth) {
		.wrapper {
			position: fixed;
			top: var(--k7-auth-top, 0px);
			inset-inline: 0;
			height: var(--k7-auth-height, 100dvh);
			overflow-y: auto;
			width: 100%;
			max-width: 452px;
			padding: 12px clamp(9px, 4vw, 16px);
			margin: 0 auto;
		}

		.v-align {
			min-height: calc(var(--k7-auth-height, 100dvh) - 24px);
			justify-content: center;
		}

		.wrapper .v-align::before {
			width: 89px !important;
			height: 23px !important;
			margin: 0 0 16px;
			align-self: flex-start;
		}

		.guest-content { padding: 0; margin: 0; }

		#guest-content-vue.public-share__content {
			width: 100%;
			max-width: none;
			padding: 22px 16px 16px;
			margin: 0;
			background: var(--k4-card, var(--color-main-background));
			border-radius: 26px;
			box-shadow: 0 12px 40px #412b4511;
			text-align: start;

			h2 {
				font-size: clamp(20px, 5.5vw, 23px);
				line-height: 1.15;
				font-weight: 720;
				letter-spacing: -.03em;
				margin: 0;
			}

			p { font-size: 15px; line-height: 1.35; margin: 8px 0 0; }
			.public-share__form { position: relative; margin: 18px 0 0; gap: 12px; }
			.auth-lock { position: absolute; z-index: 1; pointer-events: none; top: 14px; inset-inline-start: 13px; }
			.input-field { margin: 0; }
			.input-field__main-wrapper { height: 51px; border-radius: 26px !important; background: var(--k4-bg); border: none !important; }
			.input-field__input {
				height: 51px !important;
				margin: 0;
				font-size: 17px;
				padding: 15px 48px 0 !important;
				border-radius: 26px !important;
				border: 0 !important;
			}
			.input-field__label {
				inset-inline-start: 50px !important;
				margin-inline: 0;
				transition: none;
				top: 5px !important;
				transform: none !important;
				padding: 0;
				font-size: 11px;
				line-height: 14px;
				color: var(--k4-fg2);
				background: transparent;
			}
			.input-field__trailing-button {
				width: 44px !important;
				min-width: 44px;
				height: 44px;
				top: 3px;
				inset-inline-end: 4px !important;
				border-radius: 50% !important;
				color: var(--k4-fg2);
			}
			button[type=submit] { min-height: 52px; border-radius: 26px; font-size: 17px; font-weight: 650; }
		}
	}
}
</style>
