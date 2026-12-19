import { Language } from './types';

export interface SiteCopy {
  nav: { chat: string; guidelines: string; safety: string; faq: string; startChat: string };
  hero: {
    kicker: string;
    title: string;
    subtitle: string;
    regionLabel: string;
    bangladesh: string;
    worldwide: string;
    interestsLabel: string;
    interestsPlaceholder: string;
    interestsHint: string;
    ageConfirm: string;
    startButton: string;
    onlineLabel: string;
    activeRoomsLabel: string;
    waitingLabel: string;
    privacyNote: string;
    photoCaption: string;
  };
  chat: {
    searchingTitle: string;
    searchingHint: string;
    searchingSecondTabHint: string;
    cancelSearch: string;
    matchedWith: string;
    sharedInterests: string;
    strangerTyping: string;
    inputPlaceholder: string;
    send: string;
    sentLabel: string;
    seenLabel: string;
    next: string;
    confirmNext: string;
    stop: string;
    report: string;
    partnerLeft: string;
    youLeft: string;
    findNew: string;
    backHome: string;
    soundOn: string;
    soundOff: string;
    copyLink: string;
    linkCopied: string;
    bannedTitle: string;
    bannedDesc: string;
    maintenanceTitle: string;
    rateLimitWarn: string;
    linkBlockedWarn: string;
    emptyPrompt: string;
    reportTitle: string;
    reportSubtitle: string;
    reportNotePlaceholder: string;
    reportSubmit: string;
    reportSubmitted: string;
    cancel: string;
  };
  sections: {
    howTitle: string;
    howSubtitle: string;
    steps: { num: string; title: string; desc: string }[];
    safetyTitle: string;
    safetySubtitle: string;
    rules: { title: string; desc: string }[];
    faqTitle: string;
    faqs: { q: string; a: string }[];
  };
  footer: {
    tagline: string;
    note: string;
    adminPortal: string;
    copyright: string;
  };
}

export const COPY: Record<Language, SiteCopy> = {
  en: {
    nav: {
      chat: 'Chat',
      guidelines: 'Guidelines',
      safety: 'Safety',
      faq: 'FAQ',
      startChat: 'Start Chat',
    },
    hero: {
      kicker: 'Anonymous 1-on-1 text chat · Bangladesh & Worldwide',
      title: 'Talk to a random stranger. Zero signup, zero history.',
      subtitle:
        'Connect directly with someone online right now. When either person exits, the room clears from memory. Only reported chats go to safety review.',
      regionLabel: 'Matching region',
      bangladesh: 'Bangladesh',
      worldwide: 'Worldwide',
      interestsLabel: 'Topics (optional)',
      interestsPlaceholder: 'Add a topic (cricket, dhaka, music) & press Enter',
      interestsHint: 'Up to 5 topics. Shared topics match first, then open to your region.',
      ageConfirm: 'I confirm I am 18 or older and will follow the chat rules.',
      startButton: 'Start Text Chat',
      onlineLabel: 'online now',
      activeRoomsLabel: 'active chats',
      waitingLabel: 'in queue',
      privacyNote: 'No login · No profiles · Clears when you leave',
      photoCaption: 'Quiet late-night conversations across Dhaka and beyond.',
    },
    chat: {
      searchingTitle: 'Searching for a stranger...',
      searchingHint: 'Matching inside',
      searchingSecondTabHint:
        'Multi-user matching is active on this server. Open a second tab or share this URL to pair live right now.',
      cancelSearch: 'Cancel search',
      matchedWith: 'Matched with a stranger',
      sharedInterests: 'Shared topics',
      strangerTyping: 'Stranger is typing...',
      inputPlaceholder: 'Write a message... (Enter sends, Esc twice skips)',
      send: 'Send',
      sentLabel: 'Sent',
      seenLabel: 'Seen',
      next: 'Next',
      confirmNext: 'Really Next?',
      stop: 'Stop',
      report: 'Report',
      partnerLeft: 'Stranger left the chat. Temporary messages were cleared.',
      youLeft: 'You ended the chat. Temporary messages were cleared.',
      findNew: 'Find New Match',
      backHome: 'Back Home',
      soundOn: 'Sound On',
      soundOff: 'Muted',
      copyLink: 'Copy Invite Link',
      linkCopied: 'Copied',
      bannedTitle: 'Session Restricted',
      bannedDesc:
        'A moderator blocked this session after a community rule violation.',
      maintenanceTitle: 'Chat Paused for Maintenance',
      rateLimitWarn: 'Sending too fast. Wait a moment before the next message.',
      linkBlockedWarn: 'Links are not allowed in chat for safety.',
      emptyPrompt: 'Start with a hello. Keep phone numbers, OTPs, and addresses private.',
      reportTitle: 'Report Message',
      reportSubtitle:
        'Only this selected message will be sent to the restricted Admin Center for review — the rest of your chat is never saved.',
      reportNotePlaceholder: 'Extra details for moderators (optional, up to 500 chars)',
      reportSubmit: 'Send Report',
      reportSubmitted: 'Report saved for review in the Admin Center.',
      cancel: 'Cancel',
    },
    sections: {
      howTitle: 'Simple, direct, ephemeral chat',
      howSubtitle: 'No public feeds, no bios, no follower counts. Just two live browsers paired together.',
      steps: [
        {
          num: '01.',
          title: 'Pick your region',
          desc: 'Choose Bangladesh for local late-night chats or Worldwide to meet people across regions.',
        },
        {
          num: '02.',
          title: 'Pair in real time',
          desc: 'Connect directly with a stranger online, or skip right away whenever a conversation ends.',
        },
        {
          num: '03.',
          title: 'Close without a trace',
          desc: 'Leaving wipes the room from server memory. Only flagged chats are sent to moderators.',
        },
      ],
      safetyTitle: 'Rules that keep chats respectful',
      safetySubtitle: 'Anonymous rooms stay safe through reporting and the separate Admin Center.',
      rules: [
        {
          title: '18+ adults only',
          desc: 'Only adults aged 18 or above may enter SCUC.Random.MC. Underage reports are acted on promptly.',
        },
        {
          title: 'Keep personal details secret',
          desc: 'Never share phone numbers, home addresses, OTP codes, payment PINs, or private accounts.',
        },
        {
          title: 'No harassment or scams',
          desc: 'Abuse, phishing links, spam, or explicit solicitation lead to session bans.',
        },
        {
          title: 'Isolated admin review',
          desc: 'Reports are stored strictly for authorized moderators inside the locked Admin Center.',
        },
      ],
      faqTitle: 'Common questions',
      faqs: [
        {
          q: 'Do visitors need an account?',
          a: 'No. Guests start chatting immediately without email or registration. Only authorized admins sign in at the separate Admin Center.',
        },
        {
          q: 'Are conversations archived?',
          a: 'No. Messages stay in temporary RAM while both people are connected and are cleared on exit unless a user submits a report.',
        },
        {
          q: 'Can normal users open the Admin Center?',
          a: 'No. The Admin Center is locked behind verified Google sign-in, Firestore security rules, and server-side token checks.',
        },
        {
          q: 'Does SCUC.Random.MC have an Android or iOS app?',
          a: 'No. Access SCUC.Random.MC only through your web browser and avoid third-party APK files.',
        },
      ],
    },
    footer: {
      tagline: 'Anonymous random text chat for Bangladesh and worldwide.',
      note: '18+ only · No signup · Reported chats reviewed for safety.',
      adminPortal: 'Admin Center',
      copyright: '© 2026 SCUC.Random.MC',
    },
  },
  bn: {
    nav: {
      chat: 'চ্যাট',
      guidelines: 'নিয়মাবলি',
      safety: 'নিরাপত্তা',
      faq: 'প্রশ্নোত্তর',
      startChat: 'চ্যাট শুরু করুন',
    },
    hero: {
      kicker: 'বেনামী ১-টু-১ টেক্সট চ্যাট · বাংলাদেশ ও বিশ্বব্যাপী',
      title: 'অপরিচিত কারো সাথে কথা বলুন। লগইন নেই, হিস্ট্রি নেই।',
      subtitle:
        'অনলাইনে থাকা কারো সাথে সরাসরি চ্যাট করুন। যেকোনো একজন বের হলেই মেসেজ মুছে যাবে—শুধু রিপোর্ট করা চ্যাট রিভিউয়ের জন্য রাখা হয়।',
      regionLabel: 'ম্যাচিং রিজিয়ন',
      bangladesh: 'বাংলাদেশ',
      worldwide: 'বিশ্বব্যাপী',
      interestsLabel: 'টপিক (ঐচ্ছিক)',
      interestsPlaceholder: 'টপিক লিখুন (cricket, dhaka, music) ও Enter চাপুন',
      interestsHint: 'সর্বোচ্চ ৫টি টপিক। মিল থাকা টপিক আগে ম্যাচ হবে।',
      ageConfirm: 'আমি ১৮ বছর বা তার বেশি বয়সী এবং চ্যাটের নিয়মাবলি মেনে চলছি।',
      startButton: 'টেক্সট চ্যাট শুরু করুন',
      onlineLabel: 'অনলাইনে',
      activeRoomsLabel: 'চলমান চ্যাট',
      waitingLabel: 'অপেক্ষায়',
      privacyNote: 'লগইন নেই · প্রোফাইল নেই · চ্যাট শেষে মুছে যায়',
      photoCaption: 'রাতের ঢাকার নিরিবিলি আড্ডা, কোনো প্রোফাইল ছাড়াই।',
    },
    chat: {
      searchingTitle: 'স্ট্রেঞ্জার খোঁজা হচ্ছে...',
      searchingHint: 'ম্যাচ করা হচ্ছে:',
      searchingSecondTabHint:
        'সার্ভারে রিয়েল-টাইম ম্যাচিং চালু আছে। টেস্ট করতে দ্বিতীয় ব্রাউজার ট্যাবে লিঙ্কটি খুলুন অথবা বন্ধুকে পাঠান।',
      cancelSearch: 'বাতিল করুন',
      matchedWith: 'একজন স্ট্রেঞ্জার যুক্ত হয়েছেন',
      sharedInterests: 'মিল থাকা টপিক',
      strangerTyping: 'স্ট্রেঞ্জার লিখছেন...',
      inputPlaceholder: 'মেসেজ লিখুন... (Enter পাঠাবে, দুইবার Esc স্কিপ)',
      send: 'পাঠান',
      sentLabel: 'Sent',
      seenLabel: 'Seen',
      next: 'পরবর্তী',
      confirmNext: 'নিশ্চিত?',
      stop: 'থামান',
      report: 'রিপোর্ট',
      partnerLeft: 'স্ট্রেঞ্জার বেরিয়ে গেছেন। অস্থায়ী মেসেজ মুছে ফেলা হয়েছে।',
      youLeft: 'আপনি চ্যাট শেষ করেছেন। অস্থায়ী মেসেজ মুছে ফেলা হয়েছে।',
      findNew: 'নতুন ম্যাচ খুঁজুন',
      backHome: 'হোমে ফিরুন',
      soundOn: 'সাউন্ড চালু',
      soundOff: 'মিউট',
      copyLink: 'লিঙ্ক কপি',
      linkCopied: 'কপি হয়েছে',
      bannedTitle: 'সেশন ব্লক করা হয়েছে',
      bannedDesc: 'কমিউনিটি নীতিমালা ভাঙার কারণে অ্যাডমিন এই সেশনটি সীমাবদ্ধ করেছেন।',
      maintenanceTitle: 'রক্ষণাবেক্ষণের জন্য চ্যাট বন্ধ',
      rateLimitWarn: 'খুব দ্রুত মেসেজ পাঠাচ্ছেন। একটু থামুন।',
      linkBlockedWarn: 'নিরাপত্তার জন্য চ্যাটে কোনো ধরনের লিংক পাঠানো নিষিদ্ধ।',
      emptyPrompt: 'হ্যালো বলুন। ফোন নম্বর, OTP বা ঠিকানা শেয়ার করবেন না।',
      reportTitle: 'মেসেজ রিপোর্ট',
      reportSubtitle:
        'শুধু এই নির্বাচিত মেসেজটিই সুরক্ষিত Admin Center-এ রিভিউয়ের জন্য যাবে — পুরো চ্যাট কোথাও সেভ হবে না।',
      reportNotePlaceholder: 'অতিরিক্ত তথ্য (ঐচ্ছিক, সর্বোচ্চ ৫০০ অক্ষর)',
      reportSubmit: 'রিপোর্ট পাঠান',
      reportSubmitted: 'রিপোর্ট Admin Center-এ পাঠানো হয়েছে।',
      cancel: 'বাতিল',
    },
    sections: {
      howTitle: 'সহজ ও অস্থায়ী কথোপকথন',
      howSubtitle: 'কোনো ফিড নেই, ফলোয়ার নেই। শুধু দুজন মানুষের লাইভ চ্যাট।',
      steps: [
        {
          num: '০১.',
          title: 'রিজিয়ন বেছে নিন',
          desc: 'দেশের আড্ডার জন্য বাংলাদেশ অথবা বাইরে কথা বলতে বিশ্বব্যাপী বেছে নিন।',
        },
        {
          num: '০২.',
          title: 'সরাসরি ম্যাচ করুন',
          desc: 'অনলাইনে থাকা কারো সাথে সরাসরি যুক্ত হন, চাইলে মুহূর্তেই স্কিপ করুন।',
        },
        {
          num: '০৩.',
          title: 'চিহ্ন ছাড়াই বের হন',
          desc: 'চ্যাট শেষ হলে মেমোরি থেকে মেসেজ মুছে যায়। কেবল রিপোর্ট করা চ্যাট জমা থাকে।',
        },
      ],
      safetyTitle: 'নিরাপদ চ্যাটের নিয়ম',
      safetySubtitle: 'রিপোর্টগুলো আলাদা অ্যাডমিন সেন্টার থেকে পর্যালোচনা করা হয়।',
      rules: [
        {
          title: 'শুধু ১৮+ বয়সীদের জন্য',
          desc: 'ব্যবহারকারীর বয়স কমপক্ষে ১৮ বছর হতে হবে।',
        },
        {
          title: 'ব্যক্তিগত তথ্য গোপন রাখুন',
          desc: 'ফোন নম্বর, ঠিকানা, OTP বা পেমেন্ট পিন কাউকে দেবেন না।',
        },
        {
          title: 'হয়রানি ও স্ক্যাম নিষিদ্ধ',
          desc: 'গালিগালাজ, স্প্যাম লিঙ্ক বা প্রতারণা করলে সেশন ব্যান হবে।',
        },
        {
          title: 'আলাদা অ্যাডমিন রিভিউ',
          desc: 'রিপোর্টগুলো কেবল অনুমোদিত অ্যাডমিনরাই দেখতে পারেন।',
        },
      ],
      faqTitle: 'সাধারণ প্রশ্ন',
      faqs: [
        {
          q: 'এখানে অ্যাকাউন্ট খুলতে হয়?',
          a: 'না। সাধারণ ইউজাররা লগইন ছাড়াই চ্যাট করতে পারেন। শুধু অ্যাডমিনরাই Admin Center-এ সাইন-ইন করেন।',
        },
        {
          q: 'মেসেজ কি সেভ থাকে?',
          a: 'না। চ্যাট চলাকালে মেসেজ সাময়িকভাবে থাকে এবং বের হলেই মুছে যায়, যদি না কেউ রিপোর্ট করে।',
        },
        {
          q: 'সাধারণ ইউজার কি অ্যাডমিন সাইটে ঢুকতে পারবে?',
          a: 'না। Admin Center Google সাইন-ইন, Firestore rules এবং সার্ভার টোকেন যাচাইয়ের মাধ্যমে সম্পূর্ণ লক করা।',
        },
        {
          q: 'কোনো মোবাইল অ্যাপ আছে?',
          a: 'না। শুধুমাত্র ব্রাউজার থেকেই SCUC.Random.MC ব্যবহার করুন।',
        },
      ],
    },
    footer: {
      tagline: 'বাংলাদেশ ও বিশ্বব্যাপী ব্যবহারকারীদের জন্য বেনামী র‍্যান্ডম চ্যাট।',
      note: '১৮+ · কোনো সাইন-আপ নেই · রিপোর্ট রিভিউ করা হয়।',
      adminPortal: 'Admin Center',
      copyright: '© ২০২৬ SCUC.Random.MC',
    },
  },
};
