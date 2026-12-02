import type { Lang } from '@betaal/core';

/** Strings for the plain-language rule composer. Native-speaker review comes later. */
export interface ComposerStrings {
  title: string;
  label: string;
  placeholder: string;
  send: string;
  thinking: string;
  micStart: string;
  micListening: string;
  micUnsupported: string;
  micDenied: string;
  micNothing: string;
  micError: string;
  examplesLabel: string;
  exampleSound: string;
  exampleRunning: string;
  exampleDone: string;
  confirmTitle: string;
  clarifyTitle: string;
  itemLabel: string;
  countLabel: string;
  maxMinutesLabel: string;
  expectedMinutesLabel: string;
  invalidHint: string;
  save: string;
  saving: string;
  cancel: string;
  saved: string;
  needItem: string;
  tooLong: string;
  errNetwork: string;
  errTimeout: string;
  errServer: string;
  errTryAgain: string;
  errGeneric: string;
}

export const composerText: Record<Lang, ComposerStrings> = {
  en: {
    title: 'Tell Betaal in your own words',
    label: 'Your instruction',
    placeholder: 'For example: tell me after 3 cooker whistles',
    send: 'Make rule',
    thinking: 'Thinking…',
    micStart: 'Speak',
    micListening: 'Listening… tap to stop',
    micUnsupported: 'Voice input is not available here. You can type instead.',
    micDenied: 'Microphone is blocked. Allow it in the browser, or type instead.',
    micNothing: 'I did not hear anything. Tap the mic and try again, or type.',
    micError: 'Voice input did not work. You can type instead.',
    examplesLabel: 'Try one of these',
    exampleSound: 'Tell me after 3 {sound}',
    exampleRunning: 'Warn me if {machine} runs more than 15 minutes',
    exampleDone: 'Tell me when {machine} is done',
    confirmTitle: 'Is this right?',
    clarifyTitle: 'One question',
    itemLabel: 'Item',
    countLabel: 'Times',
    maxMinutesLabel: 'Maximum minutes',
    expectedMinutesLabel: 'Expected minutes',
    invalidHint: 'Please check the numbers. Save is off until they are valid.',
    save: 'Save',
    saving: 'Saving…',
    cancel: 'Cancel',
    saved: '✓ Saved',
    needItem: 'Teach a sound or a machine first, then you can add rules.',
    tooLong: 'That is too long ({n} of {max} characters). Please shorten it.',
    errNetwork: 'Could not reach Betaal. Check your internet and try again.',
    errTimeout: 'That took too long. Please try again.',
    errServer: 'Rule writing is not set up on the server yet.',
    errTryAgain: 'I could not work that out. Please try again.',
    errGeneric: 'Something went wrong. Please try again.',
  },
  hi: {
    title: 'बेताल को अपने शब्दों में बताओ',
    label: 'आपका निर्देश',
    placeholder: 'जैसे: कुकर की 3 सीटी के बाद बताना',
    send: 'नियम बनाओ',
    thinking: 'सोच रहा हूँ…',
    micStart: 'बोलो',
    micListening: 'सुन रहा हूँ… रोकने के लिए दबाओ',
    micUnsupported: 'यहाँ बोलकर लिखना उपलब्ध नहीं है। आप टाइप कर सकते हो।',
    micDenied: 'माइक्रोफ़ोन बंद है। ब्राउज़र में अनुमति दो, या टाइप करो।',
    micNothing: 'कुछ सुनाई नहीं दिया। माइक दबाकर फिर कोशिश करो, या टाइप करो।',
    micError: 'बोलकर लिखना काम नहीं किया। आप टाइप कर सकते हो।',
    examplesLabel: 'इनमें से एक आज़माओ',
    exampleSound: '{sound} 3 बार बजे तो बताना',
    exampleRunning: '{machine} 15 मिनट से ज़्यादा चले तो चेताना',
    exampleDone: '{machine} पूरी हो जाए तो बताना',
    confirmTitle: 'क्या यह सही है?',
    clarifyTitle: 'एक सवाल',
    itemLabel: 'चीज़',
    countLabel: 'बार',
    maxMinutesLabel: 'ज़्यादा से ज़्यादा मिनट',
    expectedMinutesLabel: 'अपेक्षित मिनट',
    invalidHint: 'कृपया संख्याएँ जाँचो। सही होने तक सेव बंद है।',
    save: 'सेव करो',
    saving: 'सेव हो रहा है…',
    cancel: 'रद्द करो',
    saved: '✓ सेव हो गया',
    needItem: 'पहले कोई आवाज़ या मशीन सिखाओ, फिर नियम जोड़ सकते हो।',
    tooLong: 'यह बहुत लंबा है ({max} में से {n} अक्षर)। कृपया छोटा करो।',
    errNetwork: 'बेताल तक नहीं पहुँच पाया। इंटरनेट जाँचो और फिर कोशिश करो।',
    errTimeout: 'बहुत देर लग गई। कृपया फिर कोशिश करो।',
    errServer: 'सर्वर पर नियम बनाना अभी सेट नहीं है।',
    errTryAgain: 'मैं यह समझ नहीं पाया। कृपया फिर कोशिश करो।',
    errGeneric: 'कुछ गड़बड़ हो गई। कृपया फिर कोशिश करो।',
  },
  kn: {
    title: 'ಬೇತಾಳನಿಗೆ ನಿಮ್ಮ ಮಾತಿನಲ್ಲಿ ಹೇಳಿ',
    label: 'ನಿಮ್ಮ ಸೂಚನೆ',
    placeholder: 'ಉದಾಹರಣೆ: ಕುಕ್ಕರ್ 3 ವಿಸಿಲ್ ಆದ ಮೇಲೆ ಹೇಳು',
    send: 'ನಿಯಮ ಮಾಡಿ',
    thinking: 'ಯೋಚಿಸುತ್ತಿದ್ದೇನೆ…',
    micStart: 'ಮಾತನಾಡಿ',
    micListening: 'ಕೇಳುತ್ತಿದ್ದೇನೆ… ನಿಲ್ಲಿಸಲು ಒತ್ತಿ',
    micUnsupported: 'ಇಲ್ಲಿ ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಲಭ್ಯವಿಲ್ಲ. ನೀವು ಟೈಪ್ ಮಾಡಬಹುದು.',
    micDenied: 'ಮೈಕ್ ನಿರ್ಬಂಧಿಸಲಾಗಿದೆ. ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಅನುಮತಿ ನೀಡಿ, ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.',
    micNothing: 'ಏನೂ ಕೇಳಿಸಲಿಲ್ಲ. ಮೈಕ್ ಒತ್ತಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.',
    micError: 'ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಕೆಲಸ ಮಾಡಲಿಲ್ಲ. ನೀವು ಟೈಪ್ ಮಾಡಬಹುದು.',
    examplesLabel: 'ಇವುಗಳಲ್ಲಿ ಒಂದನ್ನು ಪ್ರಯತ್ನಿಸಿ',
    exampleSound: '{sound} 3 ಬಾರಿ ಆದ ಮೇಲೆ ಹೇಳು',
    exampleRunning: '{machine} 15 ನಿಮಿಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಓಡಿದರೆ ಎಚ್ಚರಿಸು',
    exampleDone: '{machine} ಮುಗಿದಾಗ ಹೇಳು',
    confirmTitle: 'ಇದು ಸರಿಯೇ?',
    clarifyTitle: 'ಒಂದು ಪ್ರಶ್ನೆ',
    itemLabel: 'ವಸ್ತು',
    countLabel: 'ಬಾರಿ',
    maxMinutesLabel: 'ಗರಿಷ್ಠ ನಿಮಿಷ',
    expectedMinutesLabel: 'ನಿರೀಕ್ಷಿತ ನಿಮಿಷ',
    invalidHint: 'ದಯವಿಟ್ಟು ಸಂಖ್ಯೆಗಳನ್ನು ಪರಿಶೀಲಿಸಿ. ಸರಿಯಾಗುವವರೆಗೆ ಸೇವ್ ಆಫ್ ಆಗಿರುತ್ತದೆ.',
    save: 'ಸೇವ್ ಮಾಡಿ',
    saving: 'ಸೇವ್ ಆಗುತ್ತಿದೆ…',
    cancel: 'ರದ್ದು ಮಾಡಿ',
    saved: '✓ ಸೇವ್ ಆಯಿತು',
    needItem: 'ಮೊದಲು ಒಂದು ಶಬ್ದ ಅಥವಾ ಮಷೀನ್ ಕಲಿಸಿ, ನಂತರ ನಿಯಮ ಸೇರಿಸಬಹುದು.',
    tooLong: 'ಇದು ತುಂಬಾ ಉದ್ದವಾಗಿದೆ ({max} ರಲ್ಲಿ {n} ಅಕ್ಷರ). ದಯವಿಟ್ಟು ಚಿಕ್ಕದು ಮಾಡಿ.',
    errNetwork: 'ಬೇತಾಳನನ್ನು ತಲುಪಲಾಗಲಿಲ್ಲ. ಇಂಟರ್ನೆಟ್ ನೋಡಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    errTimeout: 'ತುಂಬಾ ಸಮಯ ಹಿಡಿಯಿತು. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    errServer: 'ಸರ್ವರ್‌ನಲ್ಲಿ ನಿಯಮ ರಚನೆ ಇನ್ನೂ ಸೆಟ್ ಆಗಿಲ್ಲ.',
    errTryAgain: 'ನನಗೆ ಇದು ಅರ್ಥವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    errGeneric: 'ಏನೋ ತಪ್ಪಾಯಿತು. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
};

/** Replace {name} placeholders; unknown keys become empty. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : ''));
}

/** Up to 3 example sentences. Examples that need a sound or machine are dropped when there is none. */
export function examplesFor(lang: Lang, soundName: string | undefined, machineName: string | undefined): string[] {
  const s = composerText[lang];
  const out: string[] = [];
  if (soundName !== undefined) out.push(fill(s.exampleSound, { sound: soundName }));
  if (machineName !== undefined) {
    out.push(fill(s.exampleRunning, { machine: machineName }));
    out.push(fill(s.exampleDone, { machine: machineName }));
  }
  return out;
}
