import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import pt from './locales/pt.json';

// The interface is in European Portuguese only.
i18n.use(initReactI18next).init({
  resources: {
    pt: { translation: pt },
  },
  lng: 'pt',
  fallbackLng: 'pt',
  interpolation: {
    escapeValue: false, // React already escapes rendered output
  },
  react: {
    // Resources are bundled inline (no async backend), so there is nothing
    // to suspend for; this avoids needing a <Suspense> boundary just to
    // render translated text.
    useSuspense: false,
  },
});

export default i18n;
