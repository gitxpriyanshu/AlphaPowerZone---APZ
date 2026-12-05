/**
 * Starting points for the owner's size charts. Brands differ a little, so the owner should
 * check them against the brand's own chart before publishing.
 */
export interface SizePreset {
  key: string;
  name: string;
  /** Who the chart is for (matches the product's "For" field) */
  audience: 'MEN' | 'WOMEN' | null;
  unit: 'cm' | 'in';
  columns: string[];
  measureColumns: number[];
  rows: string[][];
  howToMeasure: string;
  note?: string;
}

export const SIZE_PRESETS: SizePreset[] = [
  {
    key: 'shoes-men',
    audience: 'MEN',
    name: "Men's shoes (UK sizes)",
    unit: 'cm',
    columns: ['UK', 'US', 'EU', 'Foot length'],
    measureColumns: [3],
    rows: [
      ['6', '7', '39', '24.5'],
      ['7', '8', '40.5', '25.4'],
      ['8', '9', '42', '26.2'],
      ['9', '10', '43', '27.1'],
      ['10', '11', '44.5', '27.9'],
      ['11', '12', '46', '28.8'],
    ],
    howToMeasure:
      'Stand on a sheet of paper with your heel against a wall. Mark the tip of your longest toe and measure from the wall to the mark. Measure both feet in the evening and use the longer one.',
  },
  {
    key: 'shoes-women',
    audience: 'WOMEN',
    name: "Women's shoes (UK sizes)",
    unit: 'cm',
    columns: ['UK', 'US', 'EU', 'Foot length'],
    measureColumns: [3],
    rows: [
      ['3', '5', '36', '22.5'],
      ['4', '6', '37', '23.3'],
      ['5', '7', '38', '24.1'],
      ['6', '8', '39', '25'],
      ['7', '9', '40.5', '25.8'],
      ['8', '10', '42', '26.7'],
    ],
    howToMeasure:
      'Stand on a sheet of paper with your heel against a wall. Mark the tip of your longest toe and measure from the wall to the mark. Measure both feet in the evening and use the longer one.',
  },
  {
    key: 'tops-men',
    audience: 'MEN',
    name: "Men's T-shirts and tops",
    unit: 'cm',
    columns: ['Size', 'Chest', 'Waist'],
    measureColumns: [1, 2],
    rows: [
      ['S', '91-96', '76-81'],
      ['M', '97-102', '82-87'],
      ['L', '103-108', '88-93'],
      ['XL', '109-114', '94-99'],
      ['XXL', '115-120', '100-105'],
    ],
    howToMeasure:
      'Chest: measure around the fullest part of your chest, under the arms, keeping the tape level.\nWaist: measure around your natural waist, just above the belly button.',
  },
  {
    key: 'tops-women',
    audience: 'WOMEN',
    name: "Women's tops and sports bras",
    unit: 'cm',
    columns: ['Size', 'Bust', 'Waist', 'Hips'],
    measureColumns: [1, 2, 3],
    rows: [
      ['XS', '78-82', '60-64', '86-90'],
      ['S', '83-87', '65-69', '91-95'],
      ['M', '88-92', '70-74', '96-100'],
      ['L', '93-97', '75-79', '101-105'],
      ['XL', '98-102', '80-84', '106-110'],
    ],
    howToMeasure:
      'Bust: around the fullest part of your bust, tape level.\nWaist: around the narrowest part of your waist.\nHips: around the fullest part of your hips, feet together.',
  },
  {
    key: 'bottoms-men',
    audience: 'MEN',
    name: "Men's shorts, joggers and track pants",
    unit: 'cm',
    columns: ['Size', 'Waist', 'Hips'],
    measureColumns: [1, 2],
    rows: [
      ['S', '76-81', '90-95'],
      ['M', '82-87', '96-101'],
      ['L', '88-93', '102-107'],
      ['XL', '94-99', '108-113'],
      ['XXL', '100-105', '114-119'],
    ],
    howToMeasure:
      'Waist: around your natural waist, where you wear your trousers.\nHips: around the fullest part of your hips, feet together.',
  },
];
