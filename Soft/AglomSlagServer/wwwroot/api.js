// The public SDL input contract. Unknown JSON extensions remain on the draft;
// GraphQL receives only typed fields. Update this map when the SDL changes.
const inputTypes = {"AglomParametersInput":{"basicity":"Float!","feOinAgl":"Float!","fluxType":"FluxType!"},"BlastParametersV1Input":{"flowM3Min":"Float","pressureAti":"Float","temperatureC":"Float","humidityGm3":"Float","oxygenPct":"Float","naturalGasM3PerTHm":"Float"},"CalculateAglomInput":{"userId":"Int","compositionOfCokeAsh":"CompositionOfCokeAshInput!","compositionOfCoke":"CompositionOfCokeInput!","fluxAdditions":"FluxAdditionsInput!","chargeComponents":"[ChargeComponentInput!]!","aglomParameters":"AglomParametersInput!","createPreset":"Boolean!"},"CalculationSnapshotV1Input":{"modelVersion":"String!","inputHash":"String!","resultJson":"String!"},"CalcVariantInput":{"bfId":"Int!","userId":"Int!","calcDate":"DateTime!","variantName":"String!","isImport":"Boolean!","calculation":"CalculationSnapshotV1Input","snapshot":"ScenarioSnapshotV1Input","cokeConsumption":"Float","cokeSContent":"Float","cokeAshAmount":"Float","cokeAshCaOContent":"Float","cokeAshSiO2Content":"Float","cokeAshAl2O3Content":"Float","cokeAshMgOContent":"Float","slagSContent":"Float","slagCaOContent":"Float","slagSiO2Content":"Float","slagTiO2Content":"Float","slagAl2O3Content":"Float","slagMgOContent":"Float","ciTemperature":"Float","ciSiContent":"Float","ciSContent":"Float","ciMnContent":"Float","ciCContent":"Float","ciTiContent":"Float","ciCrContent":"Float"},"ChargeComponentInput":{"name":"String!","weight":"Float!","wet":"Float!","pmpp":"Float!","fe":"Float!","feO":"Float!","caO":"Float!","siO2":"Float!","mgO":"Float!","al2O3":"Float!","tiO2":"Float!","s":"Float!","p":"Float!","cr":"Float!","zn":"Float!","mnO":"Float!"},"ChemicalCompositionV1Input":{"fe":"Float","feO":"Float","fe2O3":"Float","siO2":"Float","al2O3":"Float","caO":"Float","mgO":"Float","mnO":"Float","tiO2":"Float","p":"Float","s":"Float","zn":"Float","lossOnIgnition":"Float","h2O":"Float","cr":"Float"},"CokeDataV1Input":{"rateKgPerTHm":"Float","ashPct":"Float","sulfurPct":"Float","volatilesPct":"Float","durabilityM25":"Float","abrasionM10":"Float","hotStrength":"Float","reactivity":"Float","fractionOver80":"Float","ashComposition":"ChemicalCompositionV1Input!"},"ComponentGuideInput":{"componentName":"String!","userId":"Int!","feContent":"Float!","feOContent":"Float","siO2Content":"Float!","al2O3Content":"Float!","caOContent":"Float!","mgOContent":"Float!","sContent":"Float!","mnOContent":"Float!","tiO2Content":"Float!"},"ComponentVariantInput":{"componentId":"Int!","componentName":"String!","consumption":"Float!","feContent":"Float!","siO2Content":"Float!","al2O3Content":"Float!","caOContent":"Float!","mgOContent":"Float!","sContent":"Float!","mnOContent":"Float!","tiO2Content":"Float!"},"CompositionOfCokeAshInput":{"fe":"Float!","caO":"Float!","siO2":"Float!","al2O3":"Float!","mgO":"Float!","p":"Float!"},"CompositionOfCokeInput":{"consumption":"Float!","percentAsh":"Float!","percentSulfur":"Float!","percentVolatiles":"Float!"},"DiagnosticLimitsV1Input":{"minViscosity1450":"Float","normalViscosity1450":"Float","maxViscosity1450":"Float","maxGradient7To25":"Float","maxGradient1400To1500":"Float","dustFeOPct":"Float"},"FactorCoefficientsV1Input":{"version":"String","coke":"[FactorCoefficientV1Input!]!","productivity":"[FactorCoefficientV1Input!]!"},"FactorCoefficientV1Input":{"key":"String!","value":"Float"},"FluxAdditionsInput":{"limestone":"FluxCompositionInput!","dolomite":"FluxCompositionInput!"},"FluxCompositionInput":{"caO":"Float!","siO2":"Float!","al2O3":"Float!","mgO":"Float!"},"HotMetalCompositionV1Input":{"si":"Float","s":"Float","mn":"Float","c":"Float","p":"Float","ti":"Float","cr":"Float"},"InputDataCokeInput":{"consumption":"Float!","sulfur":"Float!","ashAmount":"Float!","ashCaOFraction":"Float!","ashSiO2Fraction":"Float!","ashAl2O3Fraction":"Float!","ashMgOFraction":"Float!"},"InputDataIronInput":{"si":"Float!","s":"Float!","mn":"Float!","c":"Float!","ti":"Float!","cr":"Float!","temp":"Float!"},"InputDataModelInput":{"coke":"InputDataCokeInput!","iron":"InputDataIronInput!","slag":"InputDataSlagInput!","components":"[MaterialInput!]!"},"InputDataSlagInput":{"s":"Float!","caO":"Float!","siO2":"Float!","tiO2":"Float!","al2O3":"Float!","mgO":"Float!"},"LoginInput":{"email":"String","password":"String","refreshToken":"String"},"MaterialDataV1Input":{"amount":"Float","moisturePct":"Float","reducibility":"Float","rowId":"String!","componentGuideId":"Int","name":"String!","composition":"ChemicalCompositionV1Input!"},"MaterialInput":{"sourcename":"String!","consumption":"Float!","fe":"Float!","siO2":"Float!","al2O3":"Float!","caO":"Float!","mgO":"Float!","s":"Float!","mnO":"Float!","tiO2":"Float!"},"PeriodDataV1Input":{"productivityTDay":"Float","slagRateKgPerTHm":"Float","dustKgPerTHm":"Float","hotMetalTemperatureC":"Float","name":"String!","blast":"BlastParametersV1Input!","topGas":"TopGasCompositionV1Input!","hotMetal":"HotMetalCompositionV1Input!","slag":"SlagCompositionV1Input!","coke":"CokeDataV1Input!","ironOreMaterials":"[MaterialDataV1Input!]!","fluxes":"[MaterialDataV1Input!]!"},"ProjectBlastInputsV1Input":{"pressureAti":"Float","temperatureC":"Float","humidityGm3":"Float","oxygenPct":"Float","naturalGasM3PerTHm":"Float"},"ProjectCokeInputsV1Input":{"ashPct":"Float","sulfurPct":"Float","volatilesPct":"Float","durabilityM25":"Float","abrasionM10":"Float","hotStrength":"Float","reactivity":"Float","fractionOver80":"Float","ashComposition":"ChemicalCompositionV1Input!"},"ProjectHotMetalInputsV1Input":{"si":"Float","mn":"Float","c":"Float","p":"Float","ti":"Float","cr":"Float"},"ProjectInputsV1Input":{"dustKgPerTHm":"Float","hotMetalTemperatureC":"Float","blast":"ProjectBlastInputsV1Input!","hotMetal":"ProjectHotMetalInputsV1Input!","coke":"ProjectCokeInputsV1Input!","ironOreMaterials":"[MaterialDataV1Input!]!","fluxes":"[MaterialDataV1Input!]!"},"ScenarioSnapshotV1Input":{"schemaVersion":"Int!","periodKind":"PeriodKind!","oreAmountMode":"OreAmountMode!","baseline":"PeriodDataV1Input!","projectInputs":"ProjectInputsV1Input","coefficients":"FactorCoefficientsV1Input!","limits":"DiagnosticLimitsV1Input!","source":"SnapshotSourceV1Input!","values":"[ValueProvenanceV1Input!]!","userComment":"String"},"SlagCompositionV1Input":{"caO":"Float","siO2":"Float","al2O3":"Float","mgO":"Float","s":"Float","tiO2":"Float","mnO":"Float","feO":"Float"},"SnapshotSourceV1Input":{"sourceId":"String","batchId":"String","period":"String","datePrecision":"String","templateVersion":"String","kind":"String!","fileName":"String","fileSha256":"String","description":"String","sourceVariantId":"Int","sourceRevision":"Int","comparisonBaseVariantId":"Int","comparisonBaseRevision":"Int"},"TopGasCompositionV1Input":{"co":"Float","co2":"Float","h2":"Float"},"ValueProvenanceV1Input":{"path":"String!","origin":"ValueOrigin!","value":"Float","reason":"String"}};
const enumTypes = {"ApplyPolicy":["BEFORE_RESOLVER","AFTER_RESOLVER","VALIDATION"],"FluxType":["LIMESTONE","DOLOMITE"],"OreAmountMode":["KG_PER_T_HM","FRACTION"],"PeriodKind":["BASE","PROJECT"],"ValueOrigin":["MISSING","MEASURED","USER_INPUT","LEGACY_UNKNOWN","ASSUMED","DERIVED"]};

const canonicalEnums = {
  PeriodKind: ['BASE', 'PROJECT'],
  OreAmountMode: ['KG_PER_T_HM', 'FRACTION'],
  ValueOrigin: ['MISSING', 'MEASURED', 'USER_INPUT', 'LEGACY_UNKNOWN', 'ASSUMED', 'DERIVED']
};

export function typedInput(type, value) {
  if (value == null) return value;
  type = type.replace(/!$/, '');
  if (type.startsWith('[')) return value.map(item => typedInput(type.slice(1, -1), item));
  if (enumTypes[type]) {
    if (typeof value === 'number' && canonicalEnums[type]) return canonicalEnums[type][value] ?? value;
    const key = String(value).replaceAll('_', '').toLowerCase();
    return enumTypes[type].find(item => item.replaceAll('_', '').toLowerCase() === key) ?? value;
  }
  if (!inputTypes[type]) return value;
  const keys = new Map(Object.keys(value).map(key => [key.toLowerCase(), key]));
  return Object.fromEntries(Object.entries(inputTypes[type]).filter(([field]) => keys.has(field.toLowerCase()))
    .map(([field, childType]) => [field, typedInput(childType, value[keys.get(field.toLowerCase())])]));
}

export class ApiError extends Error {
  constructor(message, code = 'REQUEST_FAILED', details = null) {
    super(message); this.name = 'ApiError'; this.code = code; this.details = details;
  }
}

const brief = 'variantId revision userId bfId calcDate saveTime variantName isImport parentId';
const full = `${brief} snapshotJson calculation { modelVersion inputHash resultJson }
  blastFurnace { bfId bfName } parent { ${brief} } children { ${brief} }
  componentVariants { variantId componentId componentName consumption feContent siO2Content al2O3Content caOContent mgOContent sContent mnOContent tiO2Content }`;
const loginDocument = 'mutation($input:LoginInput!){login(input:$input){accessToken accessExpiresAt refreshToken refreshExpiresAt user{userId userName userEmail admin}}}';
const authCodes = new Set(['AUTH_NOT_AUTHENTICATED']);
const sessionKey = 'aglomslag.session';

function sessionForStorage(value) {
  if (!value) return null;
  const { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt, user } = value;
  if (typeof accessToken !== 'string' || !accessToken.trim() || typeof refreshToken !== 'string' || !refreshToken.trim()
    || typeof accessExpiresAt !== 'string' || !Number.isFinite(Date.parse(accessExpiresAt))
    || typeof refreshExpiresAt !== 'string' || !Number.isFinite(Date.parse(refreshExpiresAt))
    || !user || !Number.isInteger(user.userId) || (user.userName !== null && typeof user.userName !== 'string')
    || typeof user.userEmail !== 'string' || !user.userEmail.trim() || typeof user.admin !== 'boolean') return null;
  const { userId, userName, userEmail, admin } = user;
  return { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt, user: { userId, userName, userEmail, admin } };
}

/** @param {{ fetchImpl?: typeof fetch, now?: () => number, getSessionStorage?: () => Storage }} [options] */
export function createApi({ fetchImpl = (...args) => globalThis.fetch(...args), now = () => Date.now(), getSessionStorage } = {}) {
  let session = null, generation = 0, refreshing = null;
  let restoration, signingOut = false;
  const resetListeners = new Set();
  function updateSavedSession(value) {
    if (!getSessionStorage) return;
    try {
      const storage = getSessionStorage();
      const saved = signingOut ? null : sessionForStorage(value);
      if (saved && Date.parse(saved.refreshExpiresAt) > now()) storage.setItem(sessionKey, JSON.stringify(saved));
      else storage.removeItem(sessionKey);
    } catch {
      // Browser settings can make storage inaccessible. The in-memory session still works.
    }
  }
  function reset() {
    session = null; generation++; refreshing = null; signingOut = false;
    updateSavedSession(null);
    for (const listener of resetListeners) listener();
  }
  async function readSavedSession() {
    let saved;
    try {
      const raw = getSessionStorage().getItem(sessionKey);
      if (raw === null) return;
      saved = sessionForStorage(JSON.parse(raw));
    } catch {
      // An unreadable or malformed session cannot be restored.
    }
    if (!saved) {
      updateSavedSession(null);
      return;
    }
    if (Date.parse(saved.refreshExpiresAt) <= now()) {
      updateSavedSession(null);
      throw new ApiError('Сессия завершилась. Войдите снова.', 'AUTH_NOT_AUTHENTICATED');
    }
    session = saved;
    if (Date.parse(saved.accessExpiresAt) <= now()) await refresh();
  }
  function unchanged(start) {
    if (start !== generation) throw new ApiError('Аккаунт изменился. Повторите действие.', 'ACCOUNT_CHANGED');
  }
  async function send(path, options, token, start) {
    const headers = new Headers(options.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    let body = options.body;
    if (body != null && !(body instanceof FormData) && typeof body !== 'string') {
      headers.set('Content-Type', 'application/json'); body = JSON.stringify(body);
    }
    const response = await fetchImpl(path, { ...options, headers, body, credentials: 'omit' });
    unchanged(start);
    const payload = await response.json().catch(() => null);
    unchanged(start);
    if (!response.ok || payload?.errors?.length) {
      const error = payload?.errors?.[0];
      throw new ApiError(error?.message ?? payload?.message ?? `Ошибка HTTP ${response.status}`,
        error?.extensions?.code ?? payload?.code ?? (response.status === 401 ? 'AUTH_NOT_AUTHENTICATED' : 'REQUEST_FAILED'), payload);
    }
    return payload;
  }
  async function login(email, password) {
    reset(); const start = generation;
    const payload = await send('/graphql', { method: 'POST', body: { query: loginDocument, variables: { input: { email, password } } } }, null, start);
    unchanged(start);
    session = payload.data.login;
    updateSavedSession(session);
    return { ...session.user };
  }
  async function refresh() {
    if (refreshing) return refreshing;
    if (!session) throw new ApiError('Войдите в приложение.', 'AUTH_NOT_AUTHENTICATED');
    if (getSessionStorage && Date.parse(session.refreshExpiresAt) <= now()) {
      reset();
      throw new ApiError('Сессия завершилась. Войдите снова.', 'AUTH_NOT_AUTHENTICATED');
    }
    const start = generation, token = session.refreshToken;
    // A reload during rotation must not retry a refresh token the server may have consumed.
    updateSavedSession(null);
    const pending = (async () => {
      try {
        const payload = await send('/graphql', { method: 'POST', body: { query: loginDocument, variables: { input: { refreshToken: token } } } }, null, start);
        unchanged(start);
        session = payload.data.login;
        updateSavedSession(session);
        return { ...session.user };
      } catch (error) {
        if (start === generation) reset();
        throw error;
      } finally { if (start === generation) refreshing = null; }
    })();
    refreshing = pending;
    return pending;
  }
  async function request(path, options = {}) {
    const start = generation;
    if (!session) throw new ApiError('Войдите в приложение.', 'AUTH_NOT_AUTHENTICATED');
    const remaining = Date.parse(session.accessExpiresAt) - now();
    if (remaining <= 0 || (!getSessionStorage && remaining < 10_000)) await refresh();
    unchanged(start);
    const token = session.accessToken;
    try { return await send(path, options, token, start); }
    catch (error) {
      // An explicit auth rejection means no resolver ran. Network failures never retry writes.
      if (!authCodes.has(error.code)) throw error;
      unchanged(start);
      if (session.accessToken === token) await refresh();
      unchanged(start);
      try { return await send(path, options, session.accessToken, start); }
      catch (retryError) {
        if (authCodes.has(retryError.code) && start === generation) reset();
        throw retryError;
      }
    }
  }
  const graph = async (query, variables = {}) => (await request('/graphql', { method: 'POST', body: { query, variables } })).data;
  return {
    get user() { return session ? { ...session.user } : null; },
    onReset(callback) { resetListeners.add(callback); return () => resetListeners.delete(callback); },
    restoreSession() {
      if (!restoration && getSessionStorage && generation === 0) restoration = readSavedSession();
      return restoration ?? Promise.resolve();
    },
    login, refresh, request,
    async logout() {
      const start = generation;
      signingOut = true;
      updateSavedSession(null);
      try { if (session) await graph('mutation{logout}'); }
      finally { if (start === generation) reset(); }
    },
    async furnaces() { return (await graph('{blastFurnaces{bfId bfName}}')).blastFurnaces; },
    async listVariants({ page = 1, pageSize = 20, bfId, isImport, dateFrom, dateTo, userId } = {}) {
      return (await graph(`query($page:Int!,$pageSize:Int!,$bfId:Int,$isImport:Boolean,$dateFrom:DateTime,$dateTo:DateTime,$userId:Int){calcVariants(page:$page,pageSize:$pageSize,bfId:$bfId,isImport:$isImport,dateFrom:$dateFrom,dateTo:$dateTo,userId:$userId){items{${brief}} totalCount page pageSize}}`,
        { page, pageSize, bfId, isImport, dateFrom, dateTo, userId })).calcVariants;
    },
    async variant(id) { return (await graph(`query($id:Int!){calcVariantById(variantId:$id){${full}}}`, { id })).calcVariantById; },
    async history(id) { return (await graph('query($id:Int!){variantHistory(variantId:$id){variantId revision changedAt operation metadataJson snapshotJson componentsJson calculation{modelVersion inputHash resultJson}}}', { id })).variantHistory; },
    async createProject(id, name) { return (await graph(`mutation($id:Int!,$name:String!){createProjectVariant(sourceVariantId:$id,name:$name){${full}}}`, { id, name })).createProjectVariant; },
    async calculate(snapshot) {
      const result = (await graph('mutation($input:ScenarioSnapshotV1Input!){calculatePeriodPair(input:$input){modelVersion inputHash resultJson}}', { input: typedInput('ScenarioSnapshotV1Input', snapshot) })).calculatePeriodPair;
      return { ...JSON.parse(result.resultJson), ...result };
    },
    async save(id, input, expectedVersion) {
      return (await graph(`mutation($id:Int!,$input:CalcVariantInput!,$version:Int!){updateCalcVariant(variantId:$id,input:$input,expectedVersion:$version,components:[]){${full}}}`,
        { id, input: typedInput('CalcVariantInput', { isImport: false, ...input }), version: expectedVersion })).updateCalcVariant;
    },
    async delete(id, expectedVersion) { return (await graph('mutation($id:Int!,$version:Int!){deleteCalcVariant(variantId:$id,expectedVersion:$version)}', { id, version: expectedVersion })).deleteCalcVariant; },
    async importFile(file, { bfId, periods, useAgglomerateScreeningsProxy = false }) {
      const body = new FormData(); body.append('file', file); body.append('bfId', String(bfId));
      body.append('periods', JSON.stringify(periods)); body.append('useAgglomerateScreeningsProxy', String(useAgglomerateScreeningsProxy));
      return request('/api/imports', { method: 'POST', body });
    },
    importScenarios(document, bfId) { return request('/api/scenarios/import', { method: 'POST', body: { bfId, document } }); },
    async preset() { return (await graph('{referenceDefaultSettings{id description modelVersion coefficientCatalog{group key label unit description} coefficients{version coke{key value} productivity{key value}} limits{minViscosity1450 normalViscosity1450 maxViscosity1450 maxGradient7To25 maxGradient1400To1500 dustFeOPct}}}')).referenceDefaultSettings; },
    spec() { return request('/api/imports/specification'); }
  };
}

export const api = createApi();
