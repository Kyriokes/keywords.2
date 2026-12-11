// Reglas fijas del clasificador de títulos. Los roles y sus alias viven en la base
// (semilla: prisma/dictionary/roles.json); acá va lo que no se edita desde /admin.

export const SENIORITY_LEVELS = ["TRAINEE", "JUNIOR", "SEMI_SENIOR", "SENIOR", "LEAD"] as const;

export type Seniority = typeof SENIORITY_LEVELS[number];

export const SENIORITY_LABELS: Record<Seniority, string> = {
    TRAINEE: "Trainee",
    JUNIOR: "Junior",
    SEMI_SENIOR: "Semi Senior",
    SENIOR: "Senior",
    LEAD: "Lead",
};

export function isSeniority(value: unknown): value is Seniority {
    return typeof value === "string" && (SENIORITY_LEVELS as readonly string[]).includes(value);
}

/** Cómo aparece cada nivel en un título, en español e inglés. */
export const SENIORITY_TERMS: Record<Seniority, string[]> = {
    TRAINEE: ["trainee", "intern", "internship", "pasante", "pasantía", "becario", "becaria", "practicante"],
    JUNIOR: ["junior", "jr", "entry level"],
    SEMI_SENIOR: ["semi senior", "semisenior", "semi sr", "ssr", "mid", "mid level", "mid senior", "middle", "intermedio"],
    SENIOR: ["senior", "sr"],
    LEAD: ["lead", "líder", "principal", "staff"],
};

/**
 * Términos de nivel que también son palabras comunes ("Lead Generation", "Staff Accountant",
 * "Middle Office", "Mid Market"): cuentan como nivel solo pegados a un rol o una tecnología reconocidos
 * ("Lead Frontend Developer", "QA Lead").
 */
export const WEAK_SENIORITY_TERMS = ["lead", "staff", "principal", "middle", "mid"];

// Nombres de roles a los que las reglas se refieren. La semilla tiene que incluirlos
// (lo verifica el test de integridad de roles.json).
export const GENERIC_ROLE = "Software Developer";
export const FRONTEND_ROLE = "Frontend Developer";
export const BACKEND_ROLE = "Backend Developer";
export const FULL_STACK_ROLE = "Full Stack Developer";
/** Rol amplio: "web" acompaña a muchos puestos, así que cede ante cualquier rol más preciso del mismo título. */
export const WEB_ROLE = "Web Developer";
/** Destino manual para títulos que no corresponden a ningún rol del diccionario. */
export const OTHER_ROLE = "Otros";

/**
 * Tecnologías que delatan el rol cuando el título no lo nombra: "Java Developer" → Backend.
 * Solo se consultan si no hay una frase de rol. JavaScript y TypeScript quedan afuera a
 * propósito: sirven para frontend y backend por igual.
 */
export const TECH_HINTS: Record<string, string[]> = {
    [FRONTEND_ROLE]: ["react", "react.js", "angular", "angularjs", "vue", "vue.js", "next.js", "svelte", "html", "css", "jquery"],
    [BACKEND_ROLE]: [
        "java", "spring", "spring boot", "python", "django", "flask", "fastapi", "node", "node.js", "nestjs",
        "express", "php", "laravel", "symfony", "ruby", "ruby on rails", "rails", "go", "golang", "rust",
        "c#", ".net", "asp.net", "scala", "elixir", "api", "apis", "microservicios", "microservices",
    ],
    "Mobile Developer": ["android", "ios", "react native", "flutter", "swift", "kotlin", "xamarin", "ionic"],
    "Data Engineer": ["spark", "airflow", "etl", "databricks", "snowflake", "big data", "hadoop", "kafka"],
    "AI/ML Engineer": ["machine learning", "ml", "ai", "ia", "llm", "deep learning", "nlp", "genai", "tensorflow", "pytorch"],
    "BI Analyst": ["power bi", "tableau", "looker", "qlik"],
    "DevOps Engineer": ["kubernetes", "docker", "terraform", "ci/cd", "jenkins", "ansible"],
    "Cloud Engineer": ["aws", "azure", "gcp", "google cloud"],
    "Database Administrator": ["oracle", "sql server", "postgresql", "mysql", "pl/sql", "sql"],
    "Game Developer": ["unity", "unreal", "unreal engine"],
    "Blockchain Developer": ["solidity"],
};

/**
 * Hints que también son palabras comunes, marcas o siglas: en un título solo valen con esta escritura,
 * la misma regla `exact` que tienen en prisma/dictionary/tech.json (lo verifica el test del clasificador).
 */
export const EXACT_HINTS = ["Go", "Rust", "Swift", "Node", "Express", "Spring", "Rails", "Unity", "Oracle", "Spark", "AI", "IA", "ML"];

/**
 * Palabras sueltas que fuera de IT significan otra cosa ("Redes Sociales", "Security Guard",
 * "Soporte administrativo", "Go To Market", "Express Delivery"). Como alias de rol o como hint
 * solo cuentan si el título trae además una señal técnica: una palabra de TECH_SIGNALS, o un rol
 * o una tecnología que no estén en esta lista.
 * Va acá y no en roles.json porque sembrar no borra los alias que ya están guardados en la base.
 */
export const NEEDS_TECH_SIGNAL = [
    "redes", "security", "soporte", "mobile", "móvil", "arquitecto", "arquitecta", "architect",
    "go", "rust", "swift", "node", "express", "spring", "rails", "unity", "oracle", "spark",
];

/**
 * Palabras que por sí solas no nombran un rol, pero confirman que el título es técnico. Incluye las
 * palabras de puesto que, junto a una palabra ambigua, ya indican el rol IT ("Analista de Soporte",
 * "Security Lead", "Soporte N1", "Consultor Oracle"). Lo que no es IT aunque traiga una de estas
 * palabras ("Analista de Redes Sociales") se corta con NON_TECH_PHRASES.
 */
export const TECH_SIGNALS = [
    "engineer", "engineering", "ingeniero", "ingeniera", "ingeniería", "software", "it", "ti",
    "sistemas", "systems", "informática", "informático", "técnico", "técnica", "technical",
    "tecnología", "technology",
    "analista", "analyst", "especialista", "specialist", "consultor", "consultora", "consultant",
    "coordinador", "coordinadora", "lead", "líder", "developer", "desarrollador", "desarrolladora",
    "programador", "programadora", "n1", "n2", "n3", "nivel",
    "integración", "integration", "empresarial", "enterprise",
];

/**
 * Frases que no son IT aunque contengan una palabra de NEEDS_TECH_SIGNAL: la palabra ambigua que cae
 * dentro de una de ellas no cuenta como rol ni como tecnología, haya o no señal técnica en el título.
 */
export const NON_TECH_PHRASES = [
    "redes sociales", "social media", "go to market", "soporte administrativo", "security guard",
    "mobile marketing", "marketing mobile", "security officer",
];

/**
 * Palabras de desarrollo: una tecnología de escritura exacta (EXACT_HINTS) escrita en minúsculas
 * cuenta si va pegada a una de ellas ("desarrollador go", "spring developer").
 */
export const DEV_WORDS = [
    "developer", "desarrollador", "desarrolladora", "programador", "programadora", "programmer",
    "engineer", "ingeniero", "ingeniera", "dev",
];

/** Palabras del título que no describen el puesto; se quitan para agrupar títulos parecidos. */
export const TITLE_NOISE = [
    "remoto", "remota", "remote", "híbrido", "hibrido", "híbrida", "hybrid", "presencial", "onsite", "on-site",
    "full time", "fulltime", "part time", "parttime", "freelance", "contractor", "temporal", "urgente", "urgent",
    "latam", "argentina", "buenos aires", "caba", "de", "del", "la", "el", "en", "con", "para", "y", "e", "o",
    "a", "and", "or", "of", "the", "in", "for", "with", "at",
];
