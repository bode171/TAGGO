// Vorgefertigte Tag-Panels (lassen sich im Programm frei ändern)
import { uid } from './util.js?v=my7pbrlx';

function btn(label, color, key, lead, lag, mode = 'fix') {
  return { id: uid('b'), label, color, key, lead, lag, mode };
}
function group(name, items) {
  return { id: uid('g'), name, items: items.map(([label, key]) => ({ id: uid('d'), label, key: key || '' })) };
}

// Torwart: Paraden, Gegentore, Puckspiel – und die Technik-Begriffe aus dem Torwart-Coaching
export function goaliePanel() {
  return {
    id: uid('p'),
    name: 'Torwart',
    buttons: [
      btn('Parade', '#2ecc71', 'p', 5, 3),
      btn('Gegentor', '#e74c3c', 'g', 8, 4),
      btn('Rebound', '#f1c40f', 'r', 5, 3),
      btn('Puck festgehalten', '#2f8cff', 'f', 5, 2),
      btn('Torwart spielt Puck', '#1abc9c', 's', 4, 4),
      btn('Hinter dem Tor', '#9b59b6', 'h', 4, 4),
      btn('Breakout / Pass', '#00d2ff', 'b', 3, 4),
      btn('Torwart-Szene', '#ecf0f1', 'x', 4, 3)
    ],
    groups: [
      group('Bewertung', [['gut', ''], ['verbessern', '']]),
      group('Technik', [['Read', ''], ['Depth', ''], ['Tracking', ''], ['Centershift', ''], ['Patience', ''], ['Puckhandling', ''], ['Rebound-Kontrolle', ''], ['Positionierung', '']]),
      group('Schussort', [['Fanghand oben', ''], ['Fanghand unten', ''], ['Stockhand oben', ''], ['Stockhand unten', ''], ['Fünfloch', '']]),
      group('Option', [['Option A: over', ''], ['Option B: up', '']])
    ]
  };
}

export function defaultPanels() {
  return [
    {
      id: uid('p'),
      name: 'Eishockey Spiel',
      buttons: [
        btn('Schuss', '#ff7a1a', 's', 5, 2),
        btn('Tor', '#2ecc71', 't', 8, 4),
        btn('Gegentor', '#e74c3c', 'g', 8, 4),
        btn('Torchance', '#f1c40f', 'c', 5, 3),
        btn('Bully gewonnen', '#2f8cff', 'b', 2, 4),
        btn('Bully verloren', '#7f8c9a', 'n', 2, 4),
        btn('Pass angekommen', '#1abc9c', 'p', 3, 2),
        btn('Fehlpass', '#e84393', 'f', 3, 2),
        btn('Puckgewinn', '#a3e635', 'w', 4, 3),
        btn('Puckverlust', '#c0392b', 'v', 4, 3),
        btn('Zweikampf', '#9b59b6', 'z', 3, 3),
        btn('Strafe', '#ecf0f1', 'x', 6, 4),
        btn('Powerplay', '#00d2ff', '1', 0, 0, 'dauer'),
        btn('Unterzahl', '#ff4d6d', '2', 0, 0, 'dauer')
      ],
      groups: [
        group('Bewertung', [['Gut', ''], ['Schlecht', '']]),
        group('Drittel', [['1. Drittel', ''], ['2. Drittel', ''], ['3. Drittel', '']]),
        group('Spieler', [['#4', ''], ['#7', ''], ['#9', ''], ['#10', ''], ['#12', ''], ['#17', ''], ['#21', ''], ['#27', '']])
      ]
    },
    {
      id: uid('p'),
      name: 'Training Einzelspieler',
      buttons: [
        btn('Schuss', '#ff7a1a', 's', 4, 2),
        btn('Tor', '#2ecc71', 't', 5, 3),
        btn('Pass angekommen', '#1abc9c', 'p', 3, 2),
        btn('Pass nicht angekommen', '#e84393', 'f', 3, 2),
        btn('Stick on Puck', '#2f8cff', 'k', 3, 2),
        btn('Freilaufen anspielbar', '#f1c40f', 'a', 4, 2),
        btn('Puck erobert', '#a3e635', 'w', 4, 3),
        btn('Technik', '#9b59b6', 'q', 3, 3),
        btn('Übung', '#ecf0f1', 'u', 0, 0, 'dauer')
      ],
      groups: [
        group('Bewertung', [['Gut', ''], ['Verbessern', '']]),
        group('Seite', [['Vorhand', ''], ['Rückhand', '']])
      ]
    },
    goaliePanel()
  ];
}
