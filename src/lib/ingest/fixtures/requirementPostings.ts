// 20 avisos inventados, cada uno con una estructura distinta, y las tecnologías que una persona marcaría como
// obligatorias y deseables al leerlos. Los nombres son los del diccionario (prisma/dictionary/tech.json).

export interface RequirementPosting {
    name: string;
    text: string;
    required: string[];
    preferred: string[];
}

export const REQUIREMENT_POSTINGS: RequirementPosting[] = [
    // ── En castellano ──
    {
        name: "es: encabezados sueltos y viñetas",
        text: `Sobre nosotros
Somos una fintech con base en Buenos Aires. Nuestro monolito viejo está en PHP.

Requisitos excluyentes
• 3 años de experiencia con React
• TypeScript
• Node.js y PostgreSQL

Deseables
• Docker
• Kubernetes

Qué ofrecemos
• Prepaga
• Curso de AWS`,
        required: ["React", "TypeScript", "Node.js", "PostgreSQL"],
        preferred: ["Docker", "Kubernetes"],
    },
    {
        name: "es: todo en un renglón",
        text: `Importante empresa de seguros busca desarrollador. Requisitos: Java, Spring Boot, SQL y Git. Se valora: Angular, Docker. Ofrecemos: OSDE 310, home office y licencias de JetBrains para Kotlin.`,
        required: ["Java", "Spring Boot", "SQL", "Git"],
        preferred: ["Angular", "Docker"],
    },
    {
        name: "es: la marca va en cada renglón",
        text: `¿Qué buscamos?

- Python (excluyente)
- Django (excluyente)
- PostgreSQL (excluyente)
- AWS (deseable)
- Terraform (no excluyente)
- Inglés intermedio

Beneficios

- Clases de inglés`,
        required: ["Python", "Django", "PostgreSQL"],
        preferred: ["AWS", "Terraform"],
    },
    {
        name: "es: markdown",
        text: `## El rol
Vas a mantener nuestra plataforma de datos sobre Snowflake.

## Lo que buscamos
* **SQL** avanzado
* Python y **Apache Airflow**
* dbt

## Sumaría puntos
* Kafka
* Looker

## Proceso de selección
Una entrevista y un ejercicio de Pandas.`,
        required: ["SQL", "Python", "Apache Airflow", "dbt"],
        preferred: ["Apache Kafka", "Looker"],
    },
    {
        name: "es: mayúsculas con dos puntos y renglones sin viñeta",
        text: `RESPONSABILIDADES:
Desarrollar APIs en .NET
Dar soporte a SharePoint

REQUISITOS:
Experiencia en C#
Manejo de SQL Server
Conocimientos de Entity Framework

SE VALORARÁ:
Experiencia en Azure
Blazor

CONDICIONES:
Modalidad híbrida, notebook y Microsoft Teams`,
        required: ["C#", "SQL Server", "Entity Framework"],
        preferred: ["Azure", "Blazor"],
    },
    {
        name: "es: párrafos en negrita",
        text: `**Perfil buscado**

Tenés al menos 4 años trabajando con PHP y Laravel, manejás MySQL y Redis, y usás Git todos los días.

**Ideal si además**

Conocés Vue.js o trabajaste con Docker.

**Beneficios**

Bono anual, gimnasio y descuentos en cursos de React.`,
        required: ["PHP", "Laravel", "MySQL", "Redis", "Git"],
        preferred: ["Vue.js", "Docker"],
    },
    {
        name: "es: deseables sueltos dentro de los requisitos",
        text: `Tareas:
- Desarrollo de la app en Flutter

Requerimientos:
- Kotlin y Android nativo
- Consumo de APIs GraphQL
- Firebase
- Deseable: Swift
- Se valora experiencia con Jetpack Compose
- Manejo de Git, idealmente con GitHub Actions

Ofrecemos:
- Trabajo remoto`,
        required: ["Kotlin", "Android", "GraphQL", "Firebase", "Git"],
        preferred: ["Swift", "Jetpack Compose", "GitHub Actions"],
    },
    {
        name: "es: emojis y tuteo",
        text: `🚀 ¿Quiénes somos?
Una startup de logística hecha con Elixir.

✅ ¿Qué necesitamos de vos?
👉 JavaScript y Vue.js
👉 Experiencia con Node.js
👉 MongoDB

⭐ Plus
👉 Nuxt
👉 Cypress

🎁 Beneficios
👉 Notion y Slack para todo, sin reuniones`,
        required: ["JavaScript", "Vue.js", "Node.js", "MongoDB"],
        preferred: ["Nuxt", "Cypress"],
    },
    {
        name: "es: excluyente adentro de los deseables",
        text: `Requisitos:
1. Experiencia con Selenium
2. Java

Conocimientos deseables:
1. Cucumber
2. Jenkins
3. Postman (excluyente)
4. JMeter

Acerca de la empresa:
Trabajamos con Jira y Confluence.`,
        required: ["Selenium", "Java", "Postman"],
        preferred: ["Cucumber", "Jenkins", "JMeter"],
    },
    {
        name: "es: subtítulos adentro de los requisitos",
        text: `Requisitos

Backend
• Go
• gRPC

Infraestructura
• Kubernetes
• Terraform

No excluyente
• Rust
• Prometheus

Nuestra cultura
• Hacemos hackatones de Unity`,
        required: ["Go", "gRPC", "Kubernetes", "Terraform"],
        preferred: ["Rust", "Prometheus"],
    },
    // ── En inglés ──
    {
        name: "en: Requirements / Nice to have / Benefits",
        text: `About us
We build developer tools in Rust.

Requirements
- 5+ years with TypeScript
- React and Next.js
- GraphQL

Nice to have
- Docker
- Experience with Playwright

Benefits
- Figma license and a new laptop`,
        required: ["TypeScript", "React", "Next.js", "GraphQL"],
        preferred: ["Docker", "Playwright"],
    },
    {
        name: "en: encabezados en forma de frase",
        text: `What you'll do
• Own our Ruby on Rails monolith

What we're looking for
• Strong Python skills
• Experience with FastAPI or Flask
• PostgreSQL and Redis

It would be great if you have
• Worked with Kubernetes
• Some exposure to Go

Why join us
• We sponsor AWS certifications`,
        required: ["Python", "FastAPI", "Flask", "PostgreSQL", "Redis"],
        preferred: ["Kubernetes", "Go"],
    },
    {
        name: "en: calificaciones mínimas y preferidas",
        text: `Minimum Qualifications:
• Bachelor's degree or equivalent
• 3 years of experience in Java or C++
• Experience with Linux

Preferred Qualifications:
• Experience with Apache Spark and Hadoop
• Scala

About the job
You will work on BigQuery.`,
        required: ["Java", "C++", "Linux"],
        preferred: ["Apache Spark", "Hadoop", "Scala"],
    },
    {
        name: "en: la marca al final del renglón",
        text: `You have:

- 4 years building iOS apps with Swift
- SwiftUI in production
- Kafka is a plus
- Git
- Objective-C preferred but not required
- Firebase, nice to have

We offer:

- Remote work and a Jira-free life`,
        required: ["iOS", "Swift", "SwiftUI", "Git"],
        preferred: ["Apache Kafka", "Objective-C", "Firebase"],
    },
    {
        name: "en: prosa que nombra los requisitos sin ser encabezado",
        text: `You will gather requirements from stakeholders and turn them into Jira tickets. It is a must have role for our Salesforce migration.

**Must have**
- Terraform
- AWS
- Python

**Bonus points**
- Ansible
- Datadog

**How to apply**
Send your GitHub profile.`,
        required: ["Terraform", "AWS", "Python"],
        preferred: ["Ansible", "Datadog"],
    },
    {
        name: "en: párrafos sin viñetas",
        text: `Who you are

You are a data analyst with solid SQL and Tableau experience.

You know Python and Pandas.

Snowflake experience is a plus.

Compensation

$120k, plus a yearly budget for Power BI training.`,
        required: ["SQL", "Tableau", "Python", "Pandas"],
        preferred: ["Snowflake"],
    },
    {
        name: "en: en línea y separado por punto y coma",
        text: `Required: Angular; RxJS; TypeScript; Jest. Preferred: NestJS; Storybook. Location: Remote. Our stack also includes MongoDB.`,
        required: ["Angular", "RxJS", "TypeScript", "Jest"],
        preferred: ["NestJS", "Storybook"],
    },
    {
        name: "en: título desconocido después de la lista",
        text: `### Qualifications
- Docker
- Kubernetes
- Jenkins
- Bonus points if you know Helm

### Life at Acme
- Hack weeks with Unreal Engine

### Equal opportunity
We welcome everyone.`,
        required: ["Docker", "Kubernetes", "Jenkins"],
        preferred: ["Helm"],
    },
    {
        name: "en: deseables antes que los requisitos",
        text: `Extra credit:
* Elasticsearch
* RabbitMQ

Technical requirements:
* Spring Boot
* Hibernate
* MySQL
* Ideally, some Kotlin

Responsibilities:
* Migrate our COBOL jobs`,
        required: ["Spring Boot", "Hibernate", "MySQL"],
        preferred: ["Elasticsearch", "RabbitMQ", "Kotlin"],
    },
    {
        name: "en: obligatorio y deseable en el mismo renglón",
        text: `Skills & Experience
- React required, Redux a plus
- Node.js, preferably with NestJS
- CSS (Tailwind CSS is a plus)
- AWS experience (Azure or Google Cloud also fine)

Perks
- Annual trip and Adobe XD seats`,
        required: ["React", "Node.js", "CSS", "AWS", "Azure", "Google Cloud"],
        preferred: ["Redux", "NestJS", "Tailwind CSS"],
    },
];
