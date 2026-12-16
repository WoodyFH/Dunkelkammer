/**
 * iPhones melden in der Datei Apples interne Kennung. „iPhone13,2“ ist das
 * iPhone 12, nicht das 13. Unbekannte Kennungen bleiben, wie sie sind.
 */
const IPHONES: Record<string, string> = {
  '12,1': '11', '12,3': '11 Pro', '12,5': '11 Pro Max', '12,8': 'SE (2. Generation)',
  '13,1': '12 mini', '13,2': '12', '13,3': '12 Pro', '13,4': '12 Pro Max',
  '14,2': '13 Pro', '14,3': '13 Pro Max', '14,4': '13 mini', '14,5': '13',
  '14,6': 'SE (3. Generation)', '14,7': '14', '14,8': '14 Plus',
  '15,2': '14 Pro', '15,3': '14 Pro Max', '15,4': '15', '15,5': '15 Plus',
  '16,1': '15 Pro', '16,2': '15 Pro Max',
  '17,1': '16 Pro', '17,2': '16 Pro Max', '17,3': '16', '17,4': '16 Plus', '17,5': '16e',
};

export function cameraName(make: string, model: string): string {
  const id = /^iPhone(\d+,\d+)/.exec(model)?.[1];
  const name = id && IPHONES[id];
  return name ? `${make} iPhone ${name}` : `${make} ${model}`;
}
