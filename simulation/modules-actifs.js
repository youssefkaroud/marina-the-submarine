/* Active-module indicators derived from the telemetry payload. */

export const MODULES_CONNUS = [
  { id: 'module1', court: '1 sonar',   cle: 'sonar_cm' },
  { id: 'module2', court: '2 geo',     cle: 'geo' },
  { id: 'module3', court: '3 depth',   cle: 'profondeur_m' },
  { id: 'module4', court: '4 temp.',   cle: 'temp_c' }
];

export const IDS_MODULES = MODULES_CONNUS.map(m => m.id);

function echapperHtml(valeur) {
  return String(valeur).replace(/[&<>"']/g, caractere => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[caractere]));
}


export function modulesInconnus(actifs) {
  if (!Array.isArray(actifs)) return [];
  return actifs.filter(id => !IDS_MODULES.includes(id));
}


export function htmlModulesActifs(actifs) {
  if (actifs === null || actifs === undefined) {
    return '<span class="ma-titre">Modules:</span>' +
           '<span class="ma-puce inconnu" title="The firmware does not publish ' +
           'the modules_actifs key yet (contract v2.0)">key missing from payload</span>';
  }
  if (!Array.isArray(actifs)) {
    return '<span class="ma-titre">Modules:</span>' +
           '<span class="ma-puce inconnu" title="The modules_actifs value ' +
           'was ignored because it is not a list">value ignored</span>';
  }

  const parties = ['<span class="ma-titre">Modules:</span>'];
  for (const m of MODULES_CONNUS) {
    const vivant = actifs.includes(m.id);
    parties.push(
      `<span class="ma-puce ${vivant ? 'vivant' : 'muet'}" title="${m.id} : ` +
      `${vivant ? `publishes ${m.cle}` : `dormant — ${m.cle} is null`}">` +
      `${m.court}</span>`);
  }


  for (const id of modulesInconnus(actifs)) {
    const sur = echapperHtml(id);
    parties.push(
      `<span class="ma-puce inconnu" title="${sur} : module not described by ` +
      `contract v2.0">? ${sur}</span>`);
  }
  return parties.join('');
}


export function resumerModules(actifs) {
  if (!Array.isArray(actifs)) return { vivants: 0, muets: MODULES_CONNUS.length, inconnus: 0, publie: false };
  const vivants = MODULES_CONNUS.filter(m => actifs.includes(m.id)).length;
  return {
    vivants,
    muets: MODULES_CONNUS.length - vivants,
    inconnus: modulesInconnus(actifs).length,
    publie: true
  };
}
