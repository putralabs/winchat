use criterion::{black_box, criterion_group, criterion_main, Criterion};
use winchat::{
    auth::{hash_password, verify_password},
    common::{clean_text, hash_token, is_valid_email, is_valid_username, like_pattern, random_token, validate_password},
};

fn password_benchmarks(criterion: &mut Criterion) {
    let hash = hash_password("ValidPassword123!").expect("hash test password");
    let mut group = criterion.benchmark_group("auth_password");
    group.sample_size(10);
    group.bench_function("argon2_verify", |bencher| {
        bencher.iter(|| verify_password(black_box("ValidPassword123!"), black_box(&hash)))
    });
    group.bench_function("argon2_hash", |bencher| {
        bencher.iter(|| hash_password(black_box("ValidPassword123!")))
    });
    group.finish();
}

fn common_benchmarks(criterion: &mut Criterion) {
    let password = "ValidPassword123!";
    let email = "alex.326805@example.com";
    let username = "alex_326805";
    let search = "quarterly report";
    let token = "a".repeat(80);
    let hash = hash_token(&token);

    let mut group = criterion.benchmark_group("common");
    group.bench_function("validate_password", |bencher| {
        bencher.iter(|| validate_password(black_box(password)))
    });
    group.bench_function("is_valid_email", |bencher| {
        bencher.iter(|| is_valid_email(black_box(email)))
    });
    group.bench_function("is_valid_username", |bencher| {
        bencher.iter(|| is_valid_username(black_box(username)))
    });
    group.bench_function("like_pattern", |bencher| {
        bencher.iter(|| like_pattern(black_box(search)))
    });
    group.bench_function("clean_text", |bencher| {
        bencher.iter(|| clean_text(black_box("  hello world from WinChat  "), black_box(80)))
    });
    group.bench_function("hash_token", |bencher| {
        bencher.iter(|| hash_token(black_box(&token)))
    });
    group.bench_function("verify_token_hash", |bencher| {
        bencher.iter(|| {
            let actual = hash_token(black_box(&token));
            black_box(actual.as_str()) == black_box(hash.as_str())
        })
    });
    group.bench_function("random_token", |bencher| {
        bencher.iter(|| random_token(black_box(80)))
    });
    group.finish();
}

criterion_group!(benches, password_benchmarks, common_benchmarks);
criterion_main!(benches);
