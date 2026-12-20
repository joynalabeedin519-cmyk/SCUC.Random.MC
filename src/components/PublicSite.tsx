import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, Lock, Moon, Sun, X } from 'lucide-react';
import {
  type Language,
  type PlatformSettings,
  type Region,
} from '../shared/types';
import { COPY } from '../shared/i18n';

interface PublicSiteProps {
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  region: Region;
  onChangeRegion: (r: Region) => void;
  onlineCount: number;
  activeChats: number;
  queuedCount: number;
  settings: PlatformSettings;
  onStartChat: () => void;
  onOpenAdmin: () => void;
}

export function PublicSite({
  language,
  onChangeLanguage,
  darkMode,
  onToggleTheme,
  region,
  onChangeRegion,
  onlineCount,
  activeChats,
  queuedCount,
  settings,
  onStartChat,
  onOpenAdmin,
}: PublicSiteProps) {
  const copy = COPY[language];
  const [ageAccepted, setAgeAccepted] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [validationMsg, setValidationMsg] = useState<string | null>(null);
  const [activePhoto, setActivePhoto] = useState<number | null>(null);

  const campusPhotos = [
    {
      src: '/assets/aistudio/Gemini_Generated_Image_da573fedbb886d53__1__2e885c1f.jpeg',
      title: language === 'bn' ? 'মূল ভবন ও খেলার মাঠ' : 'Main Building & Field',
      alt: language === 'bn' ? 'SCUC কলেজের মূল লাল-সাদা ভবন ও সবুজ মাঠ' : 'SCUC main red-and-white building and green campus field',
      spanClass: 'md:col-span-5',
      aspectClass: 'aspect-[4/3] md:aspect-auto md:h-[320px] lg:h-[360px]',
    },
    {
      src: '/assets/aistudio/Gemini_Generated_Image_da573fedbb886d53_65f66786.jpeg',
      title: language === 'bn' ? 'সবুজ ক্যাম্পাস দৃশ্য' : 'Panoramic Campus View',
      alt: language === 'bn' ? 'SCUC কলেজের বিস্তৃত ক্যাম্পাস ও সবুজ মাঠের প্যানোরামিক দৃশ্য' : 'Wide panoramic view of the SCUC college building and green campus field',
      spanClass: 'md:col-span-7',
      aspectClass: 'aspect-[16/10] md:aspect-auto md:h-[320px] lg:h-[360px]',
    },
  ];

  useEffect(() => {
    if (activePhoto === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setActivePhoto(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePhoto]);

  const bothRegionsOff = !settings.bangladeshEnabled && !settings.worldwideEnabled;
  const chatPaused =
    !settings.siteOnline || !settings.chatEnabled || settings.maintenanceMode || bothRegionsOff;

  function getDisabledNotice(): string {
    if (!settings.siteOnline || settings.maintenanceMode) {
      return settings.maintenanceMessage;
    }
    if (!settings.chatEnabled) {
      return language === 'bn'
        ? 'অ্যাডমিন বর্তমানে র‍্যান্ডম চ্যাট সিস্টেম সাময়িকভাবে বন্ধ রেখেছেন।'
        : 'Random chat is currently turned off by the administrator.';
    }
    if (bothRegionsOff) {
      return language === 'bn'
        ? 'বাংলাদেশ ও ওয়ার্ল্ডওয়াইড দুটি রিজিয়নই বর্তমানে বন্ধ আছে।'
        : 'Both Bangladesh and Worldwide matching are currently turned off.';
    }
    if (region === 'bangladesh' && !settings.bangladeshEnabled) {
      return language === 'bn'
        ? 'বাংলাদেশ চ্যাট বর্তমানে বন্ধ আছে। অনুগ্রহ করে ওয়ার্ল্ডওয়াইড নির্বাচন করুন।'
        : 'Bangladesh matching is currently off. Please choose Worldwide.';
    }
    if (region === 'worldwide' && !settings.worldwideEnabled) {
      return language === 'bn'
        ? 'ওয়ার্ল্ডওয়াইড চ্যাট বর্তমানে বন্ধ আছে। অনুগ্রহ করে বাংলাদেশ নির্বাচন করুন।'
        : 'Worldwide matching is currently off. Please choose Bangladesh.';
    }
    return '';
  }

  function handleStartClick() {
    if (chatPaused) {
      setValidationMsg(getDisabledNotice());
      return;
    }
    if (
      (region === 'bangladesh' && !settings.bangladeshEnabled) ||
      (region === 'worldwide' && !settings.worldwideEnabled)
    ) {
      setValidationMsg(getDisabledNotice());
      return;
    }
    if (settings.requireAgeGate && !ageAccepted) {
      setValidationMsg(
        language === 'bn'
          ? 'চ্যাট শুরু করতে ১৮+ বয়সের সম্মতি বক্সে টিক দিন।'
          : 'Please confirm you are 18+ to start chatting.',
      );
      return;
    }
    setValidationMsg(null);
    onStartChat();
  }

  // Full-site offline state controlled by Admin Center
  if (!settings.siteOnline) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F7F6FA] dark:bg-[#0B0D14] ambient-canvas text-slate-900 dark:text-slate-100 transition-colors">
        <main className="flex-1 flex items-center justify-center px-5 py-16">
          <div className="max-w-md w-full text-center rounded-2xl bg-white/85 dark:bg-[#131724]/85 backdrop-blur-sm p-8 space-y-4 soft-card-glow">
            <p className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              SCUC.Random.MC
            </p>
            <h1 className="font-display text-2xl font-bold text-amber-600 dark:text-amber-300">
              {language === 'bn' ? 'ওয়েবসাইট বর্তমানে অফলাইন' : 'Website Temporarily Offline'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {settings.maintenanceMessage ||
                (language === 'bn'
                  ? 'রক্ষণাবেক্ষণের জন্য ওয়েবসাইটটি সাময়িকভাবে বন্ধ রাখা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
                  : 'SCUC.Random.MC is currently offline for maintenance. Please check back soon.')}
            </p>
          </div>
        </main>
        <footer className="py-6 px-5 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="p-2 rounded-lg bg-slate-200/70 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{copy.footer.adminPortal}</span>
          </button>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F6FA] dark:bg-[#0B0D14] ambient-canvas text-slate-900 dark:text-slate-100 transition-colors">
      {/* Minimal Top Bar */}
      <header className="sticky top-0 z-30 bg-[#F7F6FA]/85 dark:bg-[#0B0D14]/82 backdrop-blur-md">
        <div className="max-w-5xl h-14 sm:h-16 mx-auto px-4 sm:px-5 flex items-center justify-between gap-3 sm:gap-6">
          <a
            href="#top"
            className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            SCUC.Random.MC
          </a>

          {/* Desktop navigation */}
          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#top" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {copy.nav.chat}
            </a>
            <a href="#campus" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {language === 'bn' ? 'ক্যাম্পাস' : 'Campus'}
            </a>
            <a href="#safety" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {copy.nav.safety}
            </a>
            <a href="#faq" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {copy.nav.faq}
            </a>
            <a href="#privacy" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {language === 'bn' ? 'প্রাইভেসি' : 'Privacy'}
            </a>
          </nav>

          <button
            type="button"
            onClick={handleStartClick}
            disabled={chatPaused}
            className="px-3.5 py-2 sm:px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-slate-950 text-xs sm:text-sm font-semibold soft-cta-glow transition-all whitespace-nowrap shrink-0"
          >
            {copy.nav.startChat}
          </button>
        </div>

        {/* Mobile navigation strip — all 5 links visible and tappable */}
        <nav
          aria-label={language === 'bn' ? 'মোবাইল নেভিগেশন' : 'Mobile navigation'}
          className="flex sm:hidden items-center justify-around gap-1 px-2 py-2 border-t border-slate-200/70 dark:border-white/[0.07] text-[11px] font-medium text-slate-600 dark:text-slate-300"
        >
          <a href="#top" className="px-2 py-1 rounded-md hover:text-slate-900 dark:hover:text-white active:bg-slate-200/70 dark:active:bg-white/10 transition-colors whitespace-nowrap">
            {copy.nav.chat}
          </a>
          <a href="#campus" className="px-2 py-1 rounded-md hover:text-slate-900 dark:hover:text-white active:bg-slate-200/70 dark:active:bg-white/10 transition-colors whitespace-nowrap">
            {language === 'bn' ? 'ক্যাম্পাস' : 'Campus'}
          </a>
          <a href="#safety" className="px-2 py-1 rounded-md hover:text-slate-900 dark:hover:text-white active:bg-slate-200/70 dark:active:bg-white/10 transition-colors whitespace-nowrap">
            {copy.nav.safety}
          </a>
          <a href="#faq" className="px-2 py-1 rounded-md hover:text-slate-900 dark:hover:text-white active:bg-slate-200/70 dark:active:bg-white/10 transition-colors whitespace-nowrap">
            {language === 'bn' ? 'প্রশ্ন' : 'FAQ'}
          </a>
          <a href="#privacy" className="px-2 py-1 rounded-md hover:text-slate-900 dark:hover:text-white active:bg-slate-200/70 dark:active:bg-white/10 transition-colors whitespace-nowrap">
            {language === 'bn' ? 'প্রাইভেসি' : 'Privacy'}
          </a>
        </nav>
      </header>

      {/* Broadcast news ticker banner */}
      {settings.announcementEnabled && settings.announcementText && (
        <div
          role="region"
          aria-label={language === 'bn' ? 'সর্বশেষ নিউজ' : 'Latest news'}
          className="news-ticker-bar relative w-full border-b border-red-500/25 dark:border-red-500/20 bg-white/95 dark:bg-[#0F1420]/95 backdrop-blur-sm shadow-sm"
        >
          <div className="max-w-6xl mx-auto flex items-stretch h-9 sm:h-10 overflow-hidden">
            {/* Solid broadcast NEWS desk tag */}
            <div className="relative z-10 shrink-0 flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 bg-gradient-to-r from-red-600 to-rose-600 text-white font-display text-[11px] sm:text-xs font-bold tracking-wider uppercase select-none shadow-[6px_0_16px_-4px_rgba(220,38,38,0.45)]">
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white/80 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
              </span>
              <span>{language === 'bn' ? 'নিউজ' : 'NEWS'}</span>
            </div>

            {/* Smooth scrolling news headline track (pauses on hover/touch) */}
            <div className="news-ticker-mask flex-1 min-w-0 flex items-center overflow-hidden">
              <div className="news-ticker-track items-center text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-slate-100 tracking-[0.01em] whitespace-nowrap">
                <span className="inline-flex items-center">
                  <span>{settings.announcementText}</span>
                  <span className="mx-6 text-red-500 dark:text-red-400 font-bold" aria-hidden="true">◆</span>
                  <span>{settings.announcementText}</span>
                  <span className="mx-6 text-red-500 dark:text-red-400 font-bold" aria-hidden="true">◆</span>
                </span>
                <span className="news-ticker-dup inline-flex items-center" aria-hidden="true">
                  <span>{settings.announcementText}</span>
                  <span className="mx-6 text-red-500 dark:text-red-400 font-bold">◆</span>
                  <span>{settings.announcementText}</span>
                  <span className="mx-6 text-red-500 dark:text-red-400 font-bold">◆</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <main id="top" className="flex-1 scroll-mt-28 sm:scroll-mt-20">
        {/* Clean borderless live counters at the very top */}
        <div className="max-w-xl mx-auto px-4 sm:px-5 pt-5 sm:pt-8 pb-2">
          <div className="grid grid-cols-3 gap-2 sm:gap-4 text-center py-3 sm:py-3.5 px-2 sm:px-4 rounded-2xl bg-white/80 dark:bg-[#131724]/80 backdrop-blur-sm soft-card-glow">
            <div className="min-w-0">
              <div className="font-mono text-lg sm:text-xl font-semibold tabular-nums text-violet-600 dark:text-violet-300">
                {onlineCount}
              </div>
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-tight truncate">
                {copy.hero.onlineLabel}
              </div>
            </div>
            <div className="min-w-0">
              <div className="font-mono text-lg sm:text-xl font-semibold tabular-nums text-amber-600 dark:text-amber-300">
                {activeChats}
              </div>
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-tight truncate">
                {copy.hero.activeRoomsLabel}
              </div>
            </div>
            <div className="min-w-0">
              <div className="font-mono text-lg sm:text-xl font-semibold tabular-nums text-cyan-600 dark:text-cyan-300">
                {queuedCount}
              </div>
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-tight truncate">
                {copy.hero.waitingLabel}
              </div>
            </div>
          </div>
        </div>

        {/* Calm, borderless centered Hero & Matching Area */}
        <section className="max-w-xl mx-auto px-4 sm:px-5 pt-7 pb-14 sm:pt-14 sm:pb-24 text-center">
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mb-2.5 sm:mb-3">
            {copy.hero.kicker}
          </p>
          <h1 className="font-display text-[1.75rem] sm:text-[2.5rem] font-bold tracking-tight leading-[1.2] text-balance text-slate-950 dark:text-white mb-3.5 sm:mb-4">
            {copy.hero.title}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed mb-7 sm:mb-10 max-w-md mx-auto">
            {copy.hero.subtitle}
          </p>

          <div className="rounded-2xl bg-white/88 dark:bg-[#131724]/88 backdrop-blur-sm p-5 sm:p-7 text-left space-y-5 soft-card-glow">
            {chatPaused && (
              <div className="rounded-xl bg-amber-500/10 px-4 py-3 text-xs sm:text-sm leading-relaxed text-amber-800 dark:text-amber-200">
                {getDisabledNotice()}
              </div>
            )}

            {/* Region toggle */}
            <div>
              <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                {copy.hero.regionLabel}
              </span>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0F15]">
                <button
                  type="button"
                  disabled={!settings.bangladeshEnabled}
                  onClick={() => onChangeRegion('bangladesh')}
                  className={`py-2.5 px-2 sm:px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors truncate disabled:opacity-40 disabled:cursor-not-allowed ${
                    region === 'bangladesh' && settings.bangladeshEnabled
                      ? 'bg-white dark:bg-[#1D2533] text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {copy.hero.bangladesh}
                  {!settings.bangladeshEnabled && (
                    <span className="ml-1 text-[10px] sm:text-[11px] font-normal">
                      ({language === 'bn' ? 'বন্ধ' : 'Off'})
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!settings.worldwideEnabled}
                  onClick={() => onChangeRegion('worldwide')}
                  className={`py-2.5 px-2 sm:px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors truncate disabled:opacity-40 disabled:cursor-not-allowed ${
                    region === 'worldwide' && settings.worldwideEnabled
                      ? 'bg-white dark:bg-[#1D2533] text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {copy.hero.worldwide}
                  {!settings.worldwideEnabled && (
                    <span className="ml-1 text-[10px] sm:text-[11px] font-normal">
                      ({language === 'bn' ? 'বন্ধ' : 'Off'})
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Age confirmation */}
            {settings.requireAgeGate && (
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ageAccepted}
                  onChange={(e) => {
                    setAgeAccepted(e.target.checked);
                    if (e.target.checked) setValidationMsg(null);
                  }}
                  className="mt-0.5 h-4 w-4 rounded accent-amber-500"
                />
                <span className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {copy.hero.ageConfirm}
                </span>
              </label>
            )}

            {validationMsg && !chatPaused && (
              <p className="text-xs font-medium text-red-500">{validationMsg}</p>
            )}

            <button
              type="button"
              onClick={handleStartClick}
              disabled={chatPaused}
              className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 hover:from-amber-300 hover:to-amber-200 disabled:opacity-50 text-slate-950 font-semibold text-sm inline-flex items-center justify-center gap-2 soft-cta-glow transition-all whitespace-nowrap"
            >
              <span>{copy.hero.startButton}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <p className="text-center text-xs text-slate-500">
              {copy.hero.privacyNote}
            </p>
          </div>
        </section>

        {/* Our Campus Photo Showcase — blended seamlessly with the soft backlight */}
        <section id="campus" className="scroll-mt-28 sm:scroll-mt-20 max-w-5xl mx-auto px-4 sm:px-5 pt-2 pb-14 sm:pb-20">
          <div className="text-center max-w-lg mx-auto mb-6 sm:mb-8">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {language === 'bn' ? 'আমাদের ক্যাম্পাস' : 'Our Campus'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
              {language === 'bn'
                ? 'কলেজ ভবন ও সবুজ মাঠের দুটি পরিচিত দৃশ্য'
                : 'Two familiar moments from our college building and green field.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-5">
            {campusPhotos.map((photo, idx) => (
              <button
                key={photo.src}
                type="button"
                onClick={() => setActivePhoto(idx)}
                className={`group relative ${photo.spanClass} ${photo.aspectClass} w-full rounded-2xl overflow-hidden bg-slate-200/70 dark:bg-[#131724] soft-card-glow text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 transition-transform duration-300`}
              >
                <img
                  src={photo.src}
                  alt={photo.alt}
                  loading="lazy"
                  className="w-full h-full object-cover object-center transition-all duration-500 ease-out group-hover:scale-[1.03] dark:brightness-[0.88] dark:contrast-[1.05] dark:saturate-[0.92] group-hover:dark:brightness-100 group-hover:dark:saturate-100"
                />
                {/* Soft gradient scrim so daylight skies blend gently into light & dark backlight themes */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/60 via-slate-950/10 to-transparent dark:from-[#0B0D14]/75 dark:via-[#0B0D14]/15 dark:to-[#0B0D14]/15"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-amber-500/10 via-violet-500/5 to-transparent opacity-80 group-hover:opacity-100 transition-opacity duration-300"
                />
                <span className="absolute left-4 right-4 bottom-3.5 sm:left-5 sm:bottom-4 font-display text-sm sm:text-[15px] font-semibold text-white drop-shadow-sm">
                  {photo.title}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Airy, line-free Safety Rules */}
        <section id="safety" className="scroll-mt-28 sm:scroll-mt-20 bg-white/60 dark:bg-[#0D1117]/70">
          <div className="max-w-4xl mx-auto px-4 sm:px-5 py-12 sm:py-16">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight mb-2">
              {copy.sections.safetyTitle}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-7 sm:mb-10 leading-relaxed">
              {copy.sections.safetySubtitle}
            </p>
            <div className="grid sm:grid-cols-2 gap-6 sm:gap-8">
              {copy.sections.rules.map((rule) => (
                <div key={rule.title} className="space-y-1">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {rule.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {rule.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Airy, minimal FAQ */}
        <section id="faq" className="scroll-mt-28 sm:scroll-mt-20">
          <div className="max-w-3xl mx-auto px-4 sm:px-5 py-12 sm:py-16">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight mb-5 sm:mb-6">
              {copy.sections.faqTitle}
            </h2>
            <div className="space-y-2.5">
              {copy.sections.faqs.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-xl bg-white/75 dark:bg-white/[0.03] px-4 sm:px-5"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="w-full py-3.5 sm:py-4 flex items-center justify-between gap-3 text-left"
                    >
                      <span className="font-display text-sm sm:text-base font-medium leading-snug">
                        {item.q}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-4 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                        {item.a}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Honest, minimal Privacy Policy section */}
        <section id="privacy" className="scroll-mt-28 sm:scroll-mt-20 bg-white/60 dark:bg-[#0D1117]/70">
          <div className="max-w-4xl mx-auto px-4 sm:px-5 py-12 sm:py-16">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight mb-2">
              {language === 'bn' ? 'প্রাইভেসি ও গোপনীয়তা' : 'Privacy & Data Protection'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-7 sm:mb-10 leading-relaxed">
              {language === 'bn'
                ? 'SCUC.Random.MC সম্পূর্ণ অ্যানোনিমাসভাবে তৈরি। আমরা আপনার ব্যক্তিগত পরিচয় বা কথোপকথন সংরক্ষণ করি না।'
                : 'SCUC.Random.MC is built to stay anonymous. We do not collect your personal identity or archive your conversations.'}
            </p>
            <div className="grid sm:grid-cols-2 gap-6 sm:gap-8">
              {(language === 'bn'
                ? [
                    {
                      title: 'কোনো অ্যাকাউন্ট বা পরিচয় লাগে না',
                      desc: 'চ্যাট করার জন্য নাম, ইমেইল, ফোন নম্বর বা পাসওয়ার্ড দেওয়ার প্রয়োজন নেই। আপনি সম্পূর্ণ অজ্ঞাতনামা হিসেবেই কথা বলবেন।',
                    },
                    {
                      title: 'চ্যাট মেসেজ সেভ হয় না',
                      desc: 'সব মেসেজ শুধু অস্থায়ীভাবে RAM-এর মাধ্যমে আদান-প্রদান হয়। Next, Stop বা পেজ রিফ্রেশ করলেই মেসেজ স্থায়ীভাবে মুছে যায়।',
                    },
                    {
                      title: 'ভয়েস নোটে জিরো স্টোরেজ',
                      desc: '৩০ সেকেন্ডের পুশ-টু-টক ভয়েস ক্লিপ কোনো সার্ভার, ডাটাবেজ বা আপনার ফোনে সেভ হয় না। চ্যাট শেষ হলেই মেমোরি থেকে মুছে যায়।',
                    },
                    {
                      title: 'রিপোর্ট ৫ দিন পর অটো-ডিলিট',
                      desc: 'নিরাপত্তার জন্য কেউ নির্দিষ্ট মেসেজ রিপোর্ট করলে সেটি শুধু অ্যাডমিন সেন্টারে যায় এবং ৫ দিন পর ডাটাবেজ থেকে নিজে থেকেই মুছে যায়।',
                    },
                    {
                      title: 'সীমিত সেশন হ্যাশ',
                      desc: 'স্প্যাম ও ব্যান নিয়ন্ত্রণের জন্য কেবল একটি অস্থায়ী হ্যাশ ব্যবহার করা হয়—এর সাথে আপনার আসল পরিচয়ের কোনো সম্পর্ক নেই।',
                    },
                    {
                      title: 'সুরক্ষিত অ্যাডমিন কন্ট্রোল',
                      desc: 'অ্যাডমিন সেন্টার সম্পূর্ণ আলাদা এবং শুধু অনুমোদিত অ্যাডমিন অ্যাকাউন্ট দিয়েই প্রবেশ করা যায়।',
                    },
                  ]
                : [
                    {
                      title: 'No account or personal info required',
                      desc: 'You do not need a name, email, phone number, or password to chat. Every session starts completely anonymously.',
                    },
                    {
                      title: 'Zero chat history stored',
                      desc: 'Text messages pass through memory in real time only. Pressing Next, Stop, or refreshing immediately clears the conversation.',
                    },
                    {
                      title: 'Zero voice storage',
                      desc: '30-second Push-to-Talk voice notes are never uploaded to cloud storage, databases, or saved on your device. Buffers clear as soon as the chat ends.',
                    },
                    {
                      title: 'Reports auto-delete after 5 days',
                      desc: 'When you report a single message or chat, only that report goes to the locked Admin Center and is automatically deleted from the database after 5 days.',
                    },
                    {
                      title: 'Minimal anonymous session hash',
                      desc: 'A temporary hashed token is used strictly to manage active matching and moderation bans—never linked to your real identity.',
                    },
                    {
                      title: 'Locked Admin access',
                      desc: 'The Admin Center is completely isolated from public chat and restricted exclusively to the authorized administrator.',
                    },
                  ]
              ).map((item) => (
                <div key={item.title} className="space-y-1">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="bg-white/60 dark:bg-[#0D1117]/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-5 py-7 sm:py-8 flex flex-col items-center text-center sm:flex-row sm:text-left sm:items-center justify-between gap-4 sm:gap-5">
          <div>
            <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
              SCUC.Random.MC
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              {copy.footer.note} · {copy.footer.copyright}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2">
            {settings.languageSwitcherEnabled && (
              <div className="inline-flex rounded-lg p-0.5 bg-slate-200/70 dark:bg-white/5">
                <button
                  type="button"
                  onClick={() => onChangeLanguage('en')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    language === 'en'
                      ? 'bg-white dark:bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLanguage('bn')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    language === 'bn'
                      ? 'bg-white dark:bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  বাংলা
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="p-2 rounded-lg bg-slate-200/70 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onOpenAdmin}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{copy.footer.adminPortal}</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Campus photo lightbox */}
      {activePhoto !== null && campusPhotos[activePhoto] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={campusPhotos[activePhoto].title}
          onClick={() => setActivePhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 dark:bg-[#06070B]/88 backdrop-blur-md p-4 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-5xl w-full rounded-2xl overflow-hidden bg-[#0D1117] soft-card-glow"
          >
            <button
              type="button"
              onClick={() => setActivePhoto(null)}
              aria-label={language === 'bn' ? 'বন্ধ করুন' : 'Close'}
              className="absolute top-3 right-3 z-10 p-2 rounded-full bg-slate-950/65 hover:bg-slate-950/90 text-white backdrop-blur-sm transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={campusPhotos[activePhoto].src}
              alt={campusPhotos[activePhoto].alt}
              className="w-full max-h-[82vh] object-contain bg-[#090C10]"
            />
            <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 bg-[#0D1117]/95 text-white">
              <span className="font-display text-sm font-semibold truncate">
                {campusPhotos[activePhoto].title}
              </span>
              <span className="text-xs text-slate-400 whitespace-nowrap">
                SCUC.Random.MC
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
