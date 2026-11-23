import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { translateCustomerMortgageText } from './customer-mortgage-i18n.js';

test('Customer 360 mortgage management is bilingual across reading, CRUD, empty, and confirmation states', async () => {
  const pairs = [
    ['Hipoteca · API local', 'Mortgage · Local API'],
    ['Datos sintéticos de la propiedad seleccionada. Nada se envía a servicios externos; no se guardan números de préstamo, montos ni datos bancarios.', 'Synthetic data for the selected property. Nothing is sent to external services; loan numbers, amounts, and bank details are not stored.'],
    ['Cargando propiedades vinculadas para consultar hipotecas…', 'Loading linked properties to view mortgages…'],
    ['No hay una propiedad vinculada. Ve a Propiedades para añadir una propiedad ficticia antes de registrar la hipoteca.', 'No linked property. Go to Properties to add a synthetic property before recording a mortgage.'],
    ['Hipoteca no disponible para este rol y propiedad. Puedes reintentar tras cambiar el rol o actualizar.', 'Mortgage is unavailable for this role and property. You can retry after changing roles or refreshing.'],
    ['No hay registros de hipoteca visibles.', 'No visible mortgage records.'],
    ['Prestamista', 'Lender'], ['Estado del préstamo', 'Loan status'], ['Última verificación', 'Last verified'],
    ['Guardar cambios', 'Save changes'], ['＋ Añadir hipoteca', '＋ Add mortgage'],
    ['¿Archivar este registro sintético? No se elimina físicamente.', 'Archive this synthetic record? It will not be physically deleted.'],
    ['active', 'Active'], ['archived', 'Archived'], ['paid_off', 'Paid off'], ['escrowed', 'Included'],
  ];
  for (const [spanish, english] of pairs) {
    assert.equal(translateCustomerMortgageText(spanish, 'en'), english, `English label for ${spanish}`);
    assert.equal(translateCustomerMortgageText(english, 'es'), spanish, `Spanish label for ${english}`);
  }

  assert.equal(translateCustomerMortgageText('2 registro(s) · activos · propiedad seleccionada · rol demo Admin · datos sintéticos.', 'en'), '2 record(s) · active · selected property · demo role Admin · synthetic data.');
  assert.equal(translateCustomerMortgageText('2 record(s) · archived · selected property · demo role Admin · synthetic data.', 'es'), '2 registro(s) · archivados · propiedad seleccionada · rol demo Admin · datos sintéticos.');
  assert.equal(translateCustomerMortgageText('¿Eliminar la hipoteca ficticia de Demo Lender? Se conservará el registro y la auditoría; si hay estados de cuenta vinculados, el sistema bloqueará la eliminación.', 'en'), 'Delete the synthetic mortgage for Demo Lender? The record and audit history will remain; linked claim statements block deletion.');
  assert.equal(translateCustomerMortgageText('No se guardó: version conflict', 'en'), 'Could not save: version conflict');

  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const panel = source.match(/function renderLocalMortgagePanel\(\)[\s\S]*?\nfunction appendLocalMortgagePager/)?.[0] || '';
  assert.match(panel, /const mortgageText=value=>translateCustomerMortgageText\(value,state\.uiLanguage\)/);
  assert.match(panel, /mortgageText\(item\.loanStatus\)/);
  assert.match(source, /window\.confirm\(translateCustomerMortgageText\(restore\?/);
  assert.match(source, /window\.confirm\(translateCustomerMortgageText\(`¿Eliminar la hipoteca ficticia de/);
});
