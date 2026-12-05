/**
 * GST state codes, used for "Place of Supply" in GSTR-1 (e.g. "08-Rajasthan").
 * Names are matched loosely (case, spaces and punctuation ignored, common spellings included).
 */
const STATES: [code: string, name: string, ...aliases: string[]][] = [
  ['01', 'Jammu and Kashmir', 'jammukashmir', 'jk'],
  ['02', 'Himachal Pradesh', 'hp'],
  ['03', 'Punjab'],
  ['04', 'Chandigarh'],
  ['05', 'Uttarakhand', 'uttaranchal', 'uk'],
  ['06', 'Haryana'],
  ['07', 'Delhi', 'newdelhi', 'nctofdelhi', 'nctdelhi'],
  ['08', 'Rajasthan'],
  ['09', 'Uttar Pradesh', 'up'],
  ['10', 'Bihar'],
  ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'],
  ['13', 'Nagaland'],
  ['14', 'Manipur'],
  ['15', 'Mizoram'],
  ['16', 'Tripura'],
  ['17', 'Meghalaya'],
  ['18', 'Assam'],
  ['19', 'West Bengal', 'wb'],
  ['20', 'Jharkhand'],
  ['21', 'Odisha', 'orissa'],
  ['22', 'Chhattisgarh', 'chattisgarh', 'chhatisgarh'],
  ['23', 'Madhya Pradesh', 'mp'],
  ['24', 'Gujarat'],
  ['26', 'Dadra and Nagar Haveli and Daman and Diu', 'dadranagarhaveli', 'damandiu', 'damananddiu', 'dadraandnagarhaveli', 'dnhdd'],
  ['27', 'Maharashtra', 'mh'],
  ['29', 'Karnataka'],
  ['30', 'Goa'],
  ['31', 'Lakshadweep'],
  ['32', 'Kerala'],
  ['33', 'Tamil Nadu', 'tn'],
  ['34', 'Puducherry', 'pondicherry'],
  ['35', 'Andaman and Nicobar Islands', 'andamannicobar', 'andamanandnicobar'],
  ['36', 'Telangana'],
  ['37', 'Andhra Pradesh', 'ap'],
  ['38', 'Ladakh'],
];

const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

const LOOKUP = new Map<string, { code: string; name: string }>();
for (const [code, name, ...aliases] of STATES) {
  for (const key of [name, ...aliases]) LOOKUP.set(norm(key), { code, name });
}

/** "rajasthan" → { code: "08", name: "Rajasthan", label: "08-Rajasthan" }; null if not recognised. */
export const gstState = (state?: string | null) => {
  const hit = LOOKUP.get(norm(state || ''));
  return hit ? { ...hit, label: `${hit.code}-${hit.name}` } : null;
};
