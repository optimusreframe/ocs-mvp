// Existing manual candidate groups shared by local and authenticated editors.
export const policyCandidateFields=[
  ['client','Cliente',[['displayName','Nombre visible','text',200],['email','Email','email',254],['phone','Teléfono','tel',40]]],
  ['property','Propiedad',[['addressLine1','Dirección','text',200],['city','Ciudad','text',100],['region','Estado (2 letras)','text',2],['postalCode','ZIP','text',16]]],
  ['policy','Póliza',[['carrierName','Aseguradora','text',120],['policyNumber','Número de póliza','text',100],['effectiveDate','Vigencia desde','date',10],['expirationDate','Vigencia hasta','date',10]]],
  ['mortgage','Hipoteca',[['lenderName','Prestamista','text',160],['loanStatus','Estado del préstamo','select',24,['active','paid_off','unknown']],['escrowStatus','Estado de escrow','select',24,['escrowed','not_escrowed','unknown']]]],
  ['claim','Claim',[['lossType','Tipo de pérdida','select',40,['water','mold','wind','hurricane','fire','other']],['lossDate','Fecha de pérdida','date',10]]],
];
