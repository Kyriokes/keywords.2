// 30 renglones para medir splitRequirements, escritos antes de la corrección que miden: marcas al final, en el medio y
// encabezados. Lo que no está en ninguna de las dos listas es lo que el aviso no deja claro. El resultado esperado no
// se retoca para que dé: si cambia la lectura, cambia el código.

export interface RequirementLine {
    text: string;
    required: string[];
    preferred: string[];
}

const inRequirements = (line: string, required: string[], preferred: string[]): RequirementLine => ({
    text: `Requisitos\n- ${line}\n`, required, preferred,
});

export const REQUIREMENT_LINES: RequirementLine[] = [
    // ── La marca al final ──
    inRequirements("PHP, Laravel, MySQL, Redis (plus)", ["PHP", "Laravel", "MySQL"], ["Redis"]),
    inRequirements("Python, Django y FastAPI (este último deseable)", ["Python", "Django"], ["FastAPI"]),
    inRequirements("Angular 15+, RxJS, NgRx, Cypress nice to have", ["Angular", "RxJS"], ["Cypress"]),
    inRequirements("Kubernetes and Helm are a plus", [], ["Kubernetes", "Helm"]),
    inRequirements("Docker, Kubernetes y Terraform son deseables", [], ["Docker", "Kubernetes", "Terraform"]),
    inRequirements("C#, .NET, SQL Server; Azure sería un plus", ["C#", ".NET", "SQL Server"], ["Azure"]),
    inRequirements("Solid Go experience, Rust preferred", ["Go"], ["Rust"]),
    inRequirements("Manejo de Git - Jenkins no excluyente", ["Git"], ["Jenkins"]),
    inRequirements("Experience with Swift and Objective-C, Kotlin is a bonus", ["Swift", "Objective-C"], ["Kotlin"]),
    inRequirements("Scala or Java, Apache Spark is a must, Hadoop is a plus", ["Scala", "Java", "Apache Spark"], ["Hadoop"]),
    inRequirements("PostgreSQL required, MongoDB optional", ["PostgreSQL"], ["MongoDB"]),
    // ── La marca en el medio ──
    inRequirements("Inglés avanzado deseable, Java y Spring Boot", ["Java", "Spring Boot"], []),
    inRequirements("Docker is a plus, but Linux and Bash are essential", ["Linux", "Bash"], ["Docker"]),
    inRequirements("Experiencia en React, idealmente con Next.js, y en Node.js", ["React", "Node.js"], ["Next.js"]),
    inRequirements("A master's degree is a plus, with strong Python and SQL", ["Python", "SQL"], []),
    inRequirements("Certificación en AWS deseable, pero Terraform y Ansible sí o sí", ["Terraform", "Ansible"], ["AWS"]),
    inRequirements("Nice to have: Redis, Elasticsearch", [], ["Redis", "Elasticsearch"]),
    inRequirements("Vue.js (Nuxt a plus), TypeScript and Jest", ["Vue.js", "TypeScript", "Jest"], ["Nuxt"]),
    inRequirements("Built competitive advantage tools with Python and Snowflake", ["Python", "Snowflake"], []),
    inRequirements("Annual bonus calculation systems in COBOL and SQL", ["COBOL", "SQL"], []),
    inRequirements("GraphQL isn't required, React and Redux are", ["React", "Redux"], ["GraphQL"]),
    // ── Los encabezados ──
    { text: "Requisitos excluyentes / deseables\n- Java\n- Kafka (deseable)\n- SQL (excluyente)", required: ["SQL"], preferred: ["Apache Kafka"] },
    { text: "Must-haves and nice-to-haves:\n- Python\n- Docker is a plus", required: [], preferred: ["Docker"] },
    { text: "Deseables\n- Docker\n\nTecnologías\n- Java\n- Spring Boot", required: [], preferred: ["Docker"] },
    { text: "Nice to have\n- Redis\n- You must know Python\n- Candidates must be proficient in SQL", required: ["Python", "SQL"], preferred: ["Redis"] },
    { text: "Se requiere experiencia en:\n- Go\n- PostgreSQL\n\nSe valora:\n- Kubernetes", required: ["Go", "PostgreSQL"], preferred: ["Kubernetes"] },
    { text: "Tech stack\n- React\n- Node.js\n\nRequirements\n- TypeScript\n- AWS", required: ["TypeScript", "AWS"], preferred: [] },
    { text: "Preferred qualifications\n• Scala\n\nLanguages:\n• Java\n• Python", required: [], preferred: ["Scala"] },
    { text: "Stack requerido: PHP, Symfony y MySQL. Deseable: Docker.", required: ["PHP", "Symfony", "MySQL"], preferred: ["Docker"] },
    { text: "Plus\n- Kafka\n- Se debe manejar Linux\n\nExperiencia\n- 3 años con Ruby on Rails", required: ["Linux"], preferred: ["Apache Kafka"] },
];

/** Otros 40, escritos antes de la segunda corrección: exigencias al principio de la oración y oraciones de cierre. */
export const CLOSING_LINES: RequirementLine[] = [
    // ── La exigencia al principio y lo deseable al final ──
    inRequirements("Must have Python and Django, Redis and Celery are a plus", ["Python", "Django"], ["Redis", "Celery"]),
    inRequirements("Excluyente: PHP y MySQL, Vue.js y Docker opcionales", ["PHP", "MySQL"], ["Vue.js", "Docker"]),
    inRequirements("Se requiere Go y PostgreSQL, Kafka y Redis son deseables", ["Go", "PostgreSQL"], ["Apache Kafka", "Redis"]),
    inRequirements("Indispensable React y TypeScript, Cypress y Jest serían un plus", ["React", "TypeScript"], ["Cypress", "Jest"]),
    inRequirements("You must know C# and SQL, Azure and Docker are optional", ["C#", "SQL"], ["Azure", "Docker"]),
    inRequirements("Mandatory: Java, SQL, Kafka is nice to have", ["Java", "SQL"], ["Apache Kafka"]),
    inRequirements("Debe dominar Python y SQL, Terraform y Ansible no excluyentes", ["Python", "SQL"], ["Terraform", "Ansible"]),
    inRequirements("Must have Java and SQL but Docker and Kafka are nice to have", ["Java", "SQL"], ["Docker", "Apache Kafka"]),
    inRequirements("Required: Ruby on Rails; Redis and Docker are nice to have", ["Ruby on Rails"], ["Redis", "Docker"]),
    inRequirements("Hands-on with Kubernetes and Terraform, Ansible and Jenkins are a plus", ["Kubernetes", "Terraform"], ["Ansible", "Jenkins"]),
    inRequirements("We need Scala and SQL, Hadoop and Kafka are desirable", ["Scala", "SQL"], ["Hadoop", "Apache Kafka"]),
    inRequirements("Dominar Angular y TypeScript, Docker y Jenkins deseables", ["Angular", "TypeScript"], ["Docker", "Jenkins"]),
    inRequirements("Experto en Java y SQL, Docker y Kafka son un plus", ["Java", "SQL"], ["Docker", "Apache Kafka"]),
    // ── Los últimos ──
    inRequirements("Python, Django, Redis y Docker (los dos últimos no excluyentes)", ["Python", "Django"], ["Redis", "Docker"]),
    inRequirements("Java, SQL, Docker and Kafka (the last two are a plus)", ["Java", "SQL"], ["Docker", "Apache Kafka"]),
    inRequirements("Java, SQL, Docker y Kafka (los últimos son deseables)", ["Java", "SQL", "Docker", "Apache Kafka"], []),
    inRequirements("React, TypeScript, and GraphQL (the latter is optional)", ["React", "TypeScript"], ["GraphQL"]),
    // ── Dos pedidos en el mismo grupo ──
    inRequirements("Experiencia en Java y SQL y manejo de Docker y Kafka son deseables", ["Java", "SQL"], ["Docker", "Apache Kafka"]),
    inRequirements("Strong knowledge of Python and SQL and exposure to Redis and Kafka are a plus", ["Python", "SQL"], ["Redis", "Apache Kafka"]),
    // ── Otras formas de decir deseable ──
    inRequirements("Java y SQL, Docker será valorado", ["Java", "SQL"], ["Docker"]),
    inRequirements("Java, conocimiento de Kafka es valorado", ["Java"], ["Apache Kafka"]),
    inRequirements("Python, Docker no es requisito", ["Python"], ["Docker"]),
    inRequirements("Python and SQL, Terraform experience will be valued", ["Python", "SQL"], ["Terraform"]),
    inRequirements("Go, Rust welcome", ["Go"], ["Rust"]),
    inRequirements("No hace falta Kubernetes, Docker y Linux sí", ["Docker", "Linux"], ["Kubernetes"]),
    // ── Una oración después de las viñetas de los deseables ──
    { text: "Deseables\n- Docker\n- Kafka\n\nTe vas a sumar a un equipo que trabaja con Java y SQL.", required: [], preferred: ["Docker", "Apache Kafka"] },
    { text: "Nice to have\n- Docker\n\nYou'll work with Python and Django every day.", required: [], preferred: ["Docker"] },
    { text: "Nice to have:\n- GraphQL\nThe ideal candidate has 5 years of React.", required: [], preferred: ["GraphQL"] },
    { text: "Requisitos\n- Java\n\nDeseables\n- Kafka\n\nEl proyecto está hecho en Go y PostgreSQL.", required: ["Java"], preferred: ["Apache Kafka"] },
    { text: "Preferred qualifications\n• Redis\n\nWe use PHP and MySQL. Experience with Docker is a plus.", required: [], preferred: ["Redis", "Docker"] },
    { text: "Deseables\n- Docker\n\nEs excluyente tener experiencia en Java.", required: ["Java"], preferred: ["Docker"] },
    { text: "Bonus points\n* Terraform\n\nCandidates without AWS experience will not be considered.", required: [], preferred: ["Terraform"] },
    { text: "Deseables\n- Docker\n\nMás de 4 años trabajando con C# y .NET\n- Angular", required: [], preferred: ["Docker"] },
    { text: "Nice to have\n- Docker\n  and Kubernetes\n- Redis", required: [], preferred: ["Docker", "Kubernetes", "Redis"] },
    // ── Lo mismo, con los deseables sin viñetas ──
    { text: "Deseables\nDocker\nKafka\nConocimientos de Redis\n\nBuscamos alguien con experiencia en Java.", required: [], preferred: ["Docker", "Apache Kafka", "Redis"] },
    { text: "Nice to have\nDocker\nExperience with Kafka\n\nOur team builds everything in Scala.", required: [], preferred: ["Docker", "Apache Kafka"] },
    { text: "Requirements: Java, SQL. Nice to have: Docker. You will need solid experience with Spring Boot.", required: ["Java", "SQL"], preferred: ["Docker"] },
    { text: "Deseable: Docker, Kafka. Trabajamos con Python y Django.", required: [], preferred: ["Docker", "Apache Kafka"] },
    { text: "Se valora\nInglés avanzado\nDocker\nAl menos 3 años de experiencia en Java", required: [], preferred: ["Docker"] },
    { text: "Requisitos\n- Java\n- SQL\n\nDeseables\n- Docker\n\nSi te interesa, mandanos tu CV con tu experiencia en React.", required: ["Java", "SQL"], preferred: ["Docker"] },
];
