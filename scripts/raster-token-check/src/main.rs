//! Check the Rust token stream, including nested macro inputs and definitions.

use proc_macro2::{Spacing, TokenStream, TokenTree};
use std::error::Error;
use std::fs;
use std::path::Path;
use std::process::ExitCode;
use syn::Lit;

fn check_tokens(path: &Path, stream: TokenStream) -> bool {
    let mut clean = true;
    let mut after_member_dot = false;
    let mut previous_joint_dot = false;
    for token in stream {
        // Rust tokenizes paired tuple indices in `value.0.1` as one literal.
        // A range ending at a decimal literal (`0..0.5`) has a joint dot pair.
        let member = after_member_dot;
        after_member_dot =
            matches!(&token, TokenTree::Punct(p) if p.as_char() == '.' && !previous_joint_dot);
        previous_joint_dot = matches!(&token, TokenTree::Punct(p) if p.as_char() == '.' && p.spacing() == Spacing::Joint);
        let position = token.span().start();
        let forbidden = match token {
            TokenTree::Group(group) => {
                clean &= check_tokens(path, group.stream());
                false
            }
            TokenTree::Ident(name) => {
                matches!(name.to_string().trim_start_matches("r#"), "f32" | "f64")
            }
            TokenTree::Literal(value) => match Lit::new(value) {
                Lit::Float(float) => {
                    let paired_indices = member
                        && float.suffix().is_empty()
                        && float
                            .base10_digits()
                            .split_once('.')
                            .is_some_and(|(left, right)| {
                                left.bytes().all(|b| b.is_ascii_digit())
                                    && right.bytes().all(|b| b.is_ascii_digit())
                            });
                    !paired_indices
                }
                Lit::Int(integer) => matches!(integer.suffix(), "f32" | "f64"),
                _ => false,
            },
            TokenTree::Punct(_) => false,
        };
        if forbidden {
            eprintln!(
                "{}:{}:{}: floating-point token in integer raster source",
                path.display(),
                position.line,
                position.column + 1
            );
            clean = false;
        }
    }
    clean
}

fn main() -> Result<ExitCode, Box<dyn Error>> {
    let mut clean = true;
    let mut args = std::env::args_os().skip(1);
    let root = args.next().ok_or("expected source root")?;
    let root = Path::new(&root);
    for arg in args {
        let path = Path::new(&arg);
        let source = fs::read_to_string(root.join(path))?;
        let tokens = source
            .parse()
            .map_err(|error| format!("{}: {error}", path.display()))?;
        clean &= check_tokens(path, tokens);
    }
    Ok(if clean {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}
