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
