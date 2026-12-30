import { createInstance } from "i18next";
import type { ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import german from "./locales/de.json" with { type: "json" };

import { setAppParam } from "./page-route.js";

const names = { en: "English", de: "Deutsch" };
const key = "scanservts.language";

function supportedLanguage(language: string | null) {
	const code = language?.toLowerCase();
	return code === "en" || code === "de" ? code : undefined;
}

function initialLanguage() {
	const linked = supportedLanguage(
		new URLSearchParams(location.search).get("lang"),
	);
	if (linked) return linked;
	try {
		const stored = supportedLanguage(localStorage.getItem(key));
		if (stored) return stored;
	} catch {
		// The browser language remains available.
	}
	return supportedLanguage(navigator.language.split("-")[0]) ?? "en";
}

const i18n = createInstance();
i18n.on("languageChanged", (language) => {
	document.documentElement.lang = language;
});
void i18n.init({
	lng: initialLanguage(),
	fallbackLng: "en",
	supportedLngs: Object.keys(names),
	resources: { en: { translation: {} }, de: { translation: german } },
	initAsync: false,
	keySeparator: false,
	nsSeparator: false,
	interpolation: { prefix: "{", suffix: "}", escapeValue: false },
});

export function useText() {
	const { t } = useTranslation();
	return (message: string, values?: Record<string, string | number>) =>
		message
			? t(message, {
					defaultValue: message,
					replace: values,
					skipInterpolation: !values,
					nest: false,
				})
			: "";
}

export function LanguageProvider({ children }: { children: ReactNode }) {
	return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}

function changeLanguage(code: string) {
	const value = supportedLanguage(code) ?? "en";
	setAppParam("lang", value);
	void i18n.changeLanguage(value);
	try {
		localStorage.setItem(key, value);
	} catch {
		// Applies for this visit.
	}
}

export function LanguageControl() {
	const t = useText();
	return (
		<label>
			{t("Language")}
			<select
				value={i18n.language}
				onChange={(event) => changeLanguage(event.target.value)}
			>
				{Object.entries(names).map(([code, name]) => (
					<option value={code} key={code}>
						{name}
					</option>
				))}
			</select>
		</label>
	);
}
