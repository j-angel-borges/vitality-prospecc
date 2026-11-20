import { initializeApp } from 'firebase/app';
import { getFirestore, doc, setDoc, writeBatch, serverTimestamp, getDoc } from 'firebase/firestore';
import fs from 'fs';
import path from 'path';

const firebaseConfig = {
  projectId: "studio-4949838222-b0ffc",
  appId: "1:80221188237:web:9954a0e41b14f7627a72c4",
  apiKey: "AIzaSyCDMFOuYdRfyN8QG4f-kn9qF8ETuhtEdCY",
  authDomain: "studio-4949838222-b0ffc.firebaseapp.com",
  messagingSenderId: "80221188237"
};

const app = initializeApp(firebaseConfig);
const firestoreDb = getFirestore(app);

// Data pools for generating 80 high-fidelity realistic leads
const firstNames = [
  "Brenda Pamela", "Gladys Marlene", "Maribel", "Stephanie Nicole", "Lucía",
  "Fiorella", "Vanessa Alexandra", "Katherine", "Diana Carolina", "Milagros Beatriz",
  "Carla Valeria", "Patricia Elena", "Rosa María", "Cinthya Raquel", "Natalia",
  "Gabriela Ivonne", "Karina Lisbeth", "Andrea Celeste", "Melissa Tatiana", "Rocío del Pilar",
  "Evelyn Maricielo", "Silvia Roxana", "Daniela Jimena", "Jackeline Noemí", "Mariella Janet",
  "Giuliana Sofía", "Tatiana Abigail", "Jessica Paola", "María Teresa", "Lorena Mercedes",
  "Wendy Alexandra", "Carmen Rosa", "Erika Milena", "Antonella María", "Zulma Beatriz",
  "Giannina Roxana", "Karen Denisse", "Ana Cecilia", "Marjorie Elena", "Yessenia Janet",
  "Romina Daniela", "Vania Alessandra", "Leslie Patricia", "Johanna Nicole", "Miriam Yolanda",
  "Lizeth Karina", "Ingrid Mariela", "Sheila Veronica", "Dayana Stephanie", "Nancy Consuelo",
  "Shirley Pamela", "Beatriz Adriana", "Ursula María", "Pamela Ivette", "Gissella Yanet",
  "Lourdes Elizabeth", "Noelia Cristina", "Valeria Michelle", "Mayra Liseth", "Anali Roxana",
  "Claudia Patricia", "Cynthia Vanessa", "Sandra Milagros", "Lizbeth Katherine", "Betty Susana",
  "Denisse Andrea", "Ruth Karina", "Magaly Janeth", "Flor de María", "Jennifer Dayana",
  "Roxana Marisol", "Pilar Estefanía", "Kelly Ivonne", "Yrma Consuelo", "Fanny Melissa",
  "Deysi Carolina", "Ivonne Mariella", "Tania Elizabeth", "Zoila Esperanza", "Monica Cecilia"
];

const paternalSurnames = [
  "Salazar", "Quispe", "Huamán", "Carranza", "Fernández",
  "Chumpitaz", "Alarcón", "Solís", "Rivas", "Paredes",
  "Espinoza", "Morales", "Benavides", "Torres", "Gómez",
  "Pinedo", "Ochoa", "Valdivia", "Romero", "Cárdenas",
  "Flores", "Cabrera", "Montalvo", "Yañez", "Cordova",
  "Castro", "Reyes", "Mendoza", "Villacorta", "Campos",
  "Guillén", "Palacios", "Navarro", "Loayza", "Condori",
  "Véliz", "Hurtado", "Bustamante", "Quiroz", "Lozano",
  "Pineda", "Vidal", "Falconí", "Ugarte", "Pacheco",
  "Calderón", "Benites", "Aranda", "Villegas", "Aguirre",
  "Zavaleta", "Samamé", "Delgado", "Montenegro", "Palomino",
  "Vilca", "Seminario", "Corrales", "Huayhua", "Osorio",
  "Cavero", "Carhuapoma", "Bernabé", "Barzola", "Portocarrero",
  "Morante", "Alvites", "Chuquillanqui", "Zúñiga", "Rengifo",
  "Quinto", "Llontop", "Castañeda", "Arévalo", "Reátegui",
  "Tenorio", "Barrientos", "Chiroque", "Balbuena", "Tello"
];

const maternalSurnames = [
  "Rojas", "Ramos", "Tello", "Meza", "de Córdova",
  "Medina", "García", "Barrientos", "Prado", "Soto",
  "Chauca", "Vía", "Zúñiga", "Vega", "Villanueva",
  "Ríos", "Chávez", "Ruiz", "Cerna", "Guzmán",
  "Luna", "Peña", "Cruz", "Soto", "Díaz",
  "Beltrán", "Paucar", "Lévano", "Arce", "Neyra",
  "Mora", "Vigo", "Tapia", "Soler", "Mamani",
  "Ortiz", "Ponce", "Gil", "Barreto", "Farfán",
  "Suárez", "Cúneo", "Bravo", "Bazán", "Soria",
  "Arce", "Jara", "Chumpitaz", "Cruz", "Zegarra",
  "Ramos", "Castro", "Quiñones", "Silva", "Rojas",
  "Gómez", "Paz", "Prado", "Cárdenas", "Chero",
  "Rivas", "Huamán", "Soto", "Vega", "Castillo",
  "Cueva", "Chapa", "Torres", "Olaya", "Isla",
  "Tueros", "Díaz", "Mora", "Panduro", "Silva",
  "Melgar", "Alvarado", "Vera", "Pino", "Castañeda"
];

const districts = [
  "Santiago de Surco", "San Borja", "Miraflores", "La Molina", "San Miguel",
  "Jesús María", "Magdalena del Mar", "Pueblo Libre", "San Isidro", "Bellavista Callao",
  "Los Olivos", "Chorrillos", "Barranco", "Lince", "Surquillo",
  "La Perla", "Ate Vitarte", "San Martín de Porres"
];

const childAges = [
  "Bebé 4 meses", "1 y 3 años", "2 años", "5 y 8 años", "Recién nacido (3 semanas)",
  "Embarazada 6 meses", "3 años", "10 meses", "4 años", "2 y 6 años",
  "Bebé 7 meses", "1 año y medio", "Gemelos 8 meses", "3 y 5 años", "Embarazada 8 meses",
  "6 meses", "2 y 4 años", "9 meses", "5 años", "1 año"
];

const observationsList = [
  "Mamá primeriza. Muy interesada en demostración de cocina saludable. Esposo llega a las 7:30pm.",
  "Tiene hervidor con sarro acumulado. Usa fórmula para bebé de 5 meses. Vive en departamento.",
  "Preocupada por sartenes de teflón peladas. Familia de 4 personas. Disponibilidad sábado mañana.",
  "Hija sufre de cólicos frecuentes y alergias. Le interesa el filtro de agua y set de ollas.",
  "Vio el stand en expo maternidad. Receptiva a la degustación sin grasa ni agua hervida sucia.",
  "Embarazada de 7 meses. Quiere preparar papillas saludables. Vive cerca a parque en Miraflores.",
  "Esposo médico cirujano. Valora el grado quirúrgico 316L. Agendar cita nocturna 8pm.",
  "Cansada de comprar bidones de agua pesados. Busca purificador certificado y set mediano.",
  "Comentó que sus ollas de aluminio están manchadas de negro. Quiere cuidar a sus 2 pequeños.",
  "Vive con sus padres y sus 2 hijos de 3 y 6 años. Cocinan menú diario completo en casa.",
  "Interesada en nutrición infantil. Su bebé inicia alimentación complementaria en 2 semanas.",
  "Preguntó si el agua filtrada elimina metales pesados como plomo y cloro. Muy atenta.",
  "Actualmente hierve agua 3 veces al día en hervidor plástico. Quiere cambiar a acero inocuo.",
  "Ama de casa con negocio de repostería. Cocina todo el día y busca máxima durabilidad.",
  "Refiere que su hijo mayor tiene dermatitis atópica. El pediatra le sugirió agua pura sin cloro.",
  "Le gustó la idea de cocinar pollo y verduras en sus propios jugos sin una gota de aceite.",
  "Disponibilidad los domingos por la tarde para coordinar con su esposo presente.",
  "Compró ollas hace 1 año pero ya se les salió la capa antiadherente. Busca garantía de por vida.",
  "Familia joven. Viven en condominio nuevo. Desean equipar su cocina con lo mejor en salud.",
  "Muy amable durante la encuesta. Pide que le manden video demostrativo previo a la visita."
];

const knowledgeOptions = [
  "Sabía del teflón rayado y el sarro del hervidor",
  "Conoce sobre microplásticos en agua embotellada y botellones",
  "Le preocupa el agua de caño hervida para la leche de los niños",
  "Vio reportaje sobre metales pesados en ollas de aluminio",
  "Su pediatra le recomendó cambiar a acero quirúrgico",
  "Sabía poco pero quiere cuidar la nutrición de su bebé",
  "Tiene hervidor con óxido y sartenes desgastadas",
  "Comentó que el agua hervida le sabe raro a los bebés",
  "Muy consciente, busca sistema de filtración y cocción limpia",
  "Poco, le interesó la prueba de toxicidad gratuita en casa"
];

// Generate 80 leads
const leads = [];
const basePhone = 984500100;

for (let i = 0; i < 80; i++) {
  const numStr = String(i + 1).padStart(3, '0');
  const id = `simul-${numStr}`;
  const firstName = firstNames[i % firstNames.length];
  const pSurname = paternalSurnames[i % paternalSurnames.length];
  const mSurname = maternalSurnames[(i + 3) % maternalSurnames.length];
  const nombreMadre = `${firstName} ${pSurname} ${mSurname}`;
  const phoneSuffix = Math.floor(100000 + Math.random() * 899999);
  const celular = `9${phoneSuffix}`;
  const distrito = districts[i % districts.length];
  const edadHijos = childAges[i % childAges.length];
  const nivelPreocupacion = [8, 9, 10, 10, 9, 8, 10, 7, 9, 10][i % 10];
  const conocimientoDano = knowledgeOptions[i % knowledgeOptions.length];
  const observaciones = observationsList[i % observationsList.length];

  // Dates spread across recent weeks
  const dayOffset = Math.floor(i * 0.45);
  const hour = 9 + (i % 10);
  const minute = (i * 7) % 60;
  const d = new Date(Date.UTC(2026, 9, 15 + dayOffset, hour, minute));
  const timestamp = d.toISOString();

  // Call status distribution
  let gestCall = '';
  let obserCalls = '';
  let callHistory = [];
  let estadoCrm = 'nuevo';

  if (i >= 30 && i < 50) {
    // 20 Contactados con SC
    gestCall = 'SC';
    obserCalls = i % 2 === 0
      ? 'Contestó muy amable, le interesa demostración este fin de semana con esposo.'
      : 'Conversó 6 min. Pidió enviar catálogo por WhatsApp antes de agendar.';
    estadoCrm = 'contactado';
    callHistory = [
      {
        id: `call-${id}-1`,
        code: 'SC',
        label: 'Si contestó',
        datetime: '18/11/26 11:20am',
        observation: obserCalls
      }
    ];
  } else if (i >= 50 && i < 64) {
    // 14 Contactados con NC
    gestCall = 'NC';
    obserCalls = '1er intento sin respuesta. Timbró hasta buzón. Enviar WhatsApp.';
    estadoCrm = 'contactado';
    callHistory = [
      {
        id: `call-${id}-1`,
        code: 'NC',
        label: 'No contestó',
        datetime: '17/11/26 04:45pm',
        observation: obserCalls
      }
    ];
  } else if (i >= 64 && i < 72) {
    // 8 Re-llamar
    gestCall = 'll';
    obserCalls = 'Pidió llamar después de las 6:30pm cuando llegue del trabajo.';
    estadoCrm = 'contactado';
    callHistory = [
      {
        id: `call-${id}-1`,
        code: 'll',
        label: 'Volver a llamar',
        datetime: '19/11/26 01:15pm',
        observation: obserCalls
      }
    ];
  } else if (i >= 72 && i < 76) {
    // 4 Demo Agendada
    gestCall = 'SC';
    obserCalls = '¡Demo confirmada! Sábado 4:00pm en su domicilio. Estarán ambos esposos.';
    estadoCrm = 'demo_agendada';
    callHistory = [
      {
        id: `call-${id}-1`,
        code: 'SC',
        label: 'Si contestó',
        datetime: '19/11/26 10:30am',
        observation: obserCalls
      }
    ];
  } else if (i === 76 || i === 77) {
    // 2 Ganados / Cerrados
    gestCall = 'SC';
    obserCalls = 'Venta realizada con éxito: Set Esencial 5 Piezas + Filtro de Agua.';
    estadoCrm = 'ganado';
    callHistory = [
      {
        id: `call-${id}-1`,
        code: 'SC',
        label: 'Si contestó',
        datetime: '16/11/26 05:00pm',
        observation: obserCalls
      }
    ];
  } else if (i === 78 || i === 79) {
    // 2 Descartados
    gestCall = 'Col';
    obserCalls = 'Colgó apenas escuchó la presentación. Número no interesado.';
    estadoCrm = 'descartado';
    callHistory = [
      {
        id: `call-${id}-1`,
        code: 'Col',
        label: 'Colgó',
        datetime: '15/11/26 12:10pm',
        observation: obserCalls
      }
    ];
  } else {
    // 30 Nuevos listos para llamar
    gestCall = '';
    obserCalls = '';
    estadoCrm = 'nuevo';
    callHistory = [];
  }

  const salesRep = i % 3 === 0 ? 'Jose Angel' : (i % 3 === 1 ? 'Ric' : 'Jangel');

  leads.push({
    id,
    timestamp,
    rowOrder: i + 1,
    nivelPreocupacion,
    conocimientoDano,
    edadHijos,
    preguntaCondicional: "¿Desea comprobar la pureza del agua y utensilios de su cocina mediante una prueba sin costo?",
    respuestaCondicional: "Sí, me interesa",
    interesSolucion: "Sí",
    nombreMadre,
    celular,
    distrito,
    observaciones,
    gestCall,
    obserCalls,
    callHistory,
    sheetTab: "simul",
    estadoCrm,
    salesRep,
    tipoLead: "cliente"
  });
}

// 1. Write to src/data/simulLeads.ts
const fileContent = `// Archivo autogenerado con 80 leads simulados realistas para la pestaña 'simul'
import { LeadData } from './leadTypes';

export const SIMUL_LEADS: LeadData[] = ${JSON.stringify(leads, null, 2)};
`;

const outputPath = path.resolve('src/data/simulLeads.ts');
fs.writeFileSync(outputPath, fileContent, 'utf-8');
console.log(`✓ Archivo ${outputPath} creado exitosamente con ${leads.length} leads simulados.`);

// 2. Batch write to Firestore
async function seedFirestore() {
  console.log('Sincronizando 80 leads simulados con Firestore...');
  
  // Update crm_settings/config sheetTabs to ensure 'simul' is registered
  const settingsDocRef = doc(firestoreDb, 'crm_settings', 'config');
  try {
    const snap = await getDoc(settingsDocRef);
    let tabs = ['Prospecc', 'simul', 'Clientes', 'Mod Aviacion (JA)', 'Mod FS Import', 'REF Eliana Aspillaga', 'REF Laura Torres Alvarez', 'REF Juliana Gil', 'REF Juan Cabanillas', 'REF Rita', 'REF Abigail', 'CC Faviana', 'Mod Avcn (R)'];
    if (snap.exists() && Array.isArray(snap.data()?.sheetTabs)) {
      const existing = snap.data().sheetTabs;
      if (!existing.includes('simul')) {
        tabs = [existing[0] || 'Prospecc', 'simul', ...existing.slice(1)];
      } else {
        tabs = existing;
      }
    }
    await setDoc(settingsDocRef, { sheetTabs: tabs, updatedAt: serverTimestamp() }, { merge: true });
    console.log('✓ Configuración de pestañas en Firestore actualizada con pestaña "simul".');
  } catch (err) {
    console.warn('Advertencia actualizando crm_settings:', err);
  }

  // Batch insert leads (in chunks of 50 to be safe under Firestore limit)
  const chunkSize = 50;
  for (let c = 0; c < leads.length; c += chunkSize) {
    const chunk = leads.slice(c, c + chunkSize);
    const batch = writeBatch(firestoreDb);
    for (const lead of chunk) {
      const leadRef = doc(firestoreDb, 'leads', lead.id);
      batch.set(leadRef, {
        ...lead,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true });
    }
    await batch.commit();
    console.log(`✓ Batch guardado: leads ${c + 1} a ${c + chunk.length}`);
  }

  console.log('✓ ¡Todos los 80 leads de la pestaña "simul" fueron subidos exitosamente a Firestore!');
  process.exit(0);
}

seedFirestore().catch(e => {
  console.error('Error en seedFirestore:', e);
  process.exit(1);
});
